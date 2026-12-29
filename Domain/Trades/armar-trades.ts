import { diaDeTrading } from "../Dinero/dia-de-trading";
import type { FilaTelemetria } from "./estado-en-vivo";

export type Trade = Readonly<{
  accountName: string;
  saldoFinal: number | null;
  connectionName: string;
  direccion: "Long" | "Short" | null;
  cantidadEjecuciones: number;
  planoAt: string | null;
  instrumentos: readonly string[];
  ultimoEventoAt: string;
  minimoNetLiq: number | null;
  minimoNetLiqAt: string | null;
  abiertoAt: string;
  saldoInicial: number | null;
  eventoAperturaId: number;
  quantity: number;
  resultado: number | null;
  asentadoAt: string | null;
  estado: "closed" | "open" | "settling";
  /** Open, but the broker has shown no position since then: closes on its own after a quiet period. */
  planoQuietoDesde?: string;
  /** Orden que lo abrió, como la numera Ninja en esa cuenta. */
  orden: string | null;
  /** Plata que entró (o salió, en negativo) mientras el trade estaba abierto: no es parte del resultado. */
  dineroEnMedio: Readonly<{ at: string; monto: number }> | null;
}>;

const ventanaAsentamientoMs = 10_000;
/** Un trade con ejecuciones perdidas cierra solo después de este tiempo con el broker plano. */
export const ventanaCierrePorQuietudMs = 10 * 60_000;
const ventanaCorrelacionAperturaMs = ventanaAsentamientoMs;

function numero(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function efectivoAsentado(fila: FilaTelemetria): number | null {
  if (fila.event_type !== "balance") return null;
  const cashValue = numero(fila.payload.cashValue);
  const netLiquidation = numero(fila.payload.netLiquidation);
  if (cashValue === null || fila.payload.reconnect === true) return null;
  if (netLiquidation === null) return cashValue;
  // Antes de la apertura Ninja puede descontar comisiones unos milisegundos
  // antes de informar la posición. Conservamos el último saldo realmente plano
  // para que esas comisiones formen parte del resultado de la operación.
  return netLiquidation !== null && netLiquidation > 0 && Math.abs(cashValue - netLiquidation) < 0.005
    ? cashValue
    : null;
}

function esPosicionAbierta(fila: FilaTelemetria) {
  return fila.event_type === "position"
    && typeof fila.payload.quantity === "number"
    && fila.payload.quantity > 0
    && fila.payload.marketPosition !== "Flat";
}

function esEjecucionDeCierre(fila: FilaTelemetria) {
  if (fila.event_type !== "execution") return false;
  const action = typeof fila.payload.orderAction === "string"
    ? fila.payload.orderAction.toLowerCase()
    : "";
  return action === "sell" || action === "buytocover";
}

function cierreAbrePosicion(
  fila: FilaTelemetria,
  indiceFila: number,
  ordenadas: readonly FilaTelemetria[],
) {
  if (!esEjecucionDeCierre(fila) || !fila.instrument) return false;
  const occurredAt = Date.parse(fila.occurred_at);
  return ordenadas.slice(indiceFila + 1).some((candidate) => {
    const delay = Date.parse(candidate.occurred_at) - occurredAt;
    // Ninja puede informar ejecución, comisiones, saldos y recién después la
    // posición. Usamos la misma ventana de estabilización del ciclo para no
    // perder los costos previos a la posición por latencia del proveedor.
    if (delay > ventanaCorrelacionAperturaMs) return false;
    return delay >= 0 && candidate.instrument === fila.instrument && esPosicionAbierta(candidate);
  });
}

type TradeEnCurso = {
  accountName: string;
  /** El saldo inicial salió de una lectura plana real (no de un valor de respaldo). */
  saldoInicialObservado: boolean;
  saldoFinal: number | null;
  connectionName: string;
  direccion: "Long" | "Short" | null;
  cantidadEjecuciones: number;
  idsEjecuciones: Set<string>;
  netoEjecuciones: Map<string, number>;
  ejecucionesLegibles: boolean;
  planoAt: string | null;
  instrumentos: Set<string>;
  ultimaEjecucionAt: string | null;
  ultimoEventoAt: string;
  minimoNetLiq: number | null;
  minimoNetLiqAt: string | null;
  abiertoAt: string;
  saldoInicial: number | null;
  eventoAperturaId: number;
  quantity: number;
  posiciones: Map<string, boolean>;
  filas: FilaTelemetria[];
  vioPosicionAbierta: boolean;
  /** La lectura de la que salió el saldo inicial. */
  lecturaInicial: FilaTelemetria | null;
};

/** Ninja informa posiciones tarde y desordenadas (ráfagas del copiador, PCs lentas) y
 * nombra las órdenes distinto en cada PC: cada ejecución cuenta solo por su signo
 * (compra suma, venta resta) y una sola vez por executionId. Si una no se puede leer,
 * no se usa el cierre por ejecuciones. */
function sumarEjecucion(trade: TradeEnCurso, execution: FilaTelemetria) {
  const executionId = typeof execution.payload.executionId === "string" ? execution.payload.executionId : null;
  if (executionId && trade.idsEjecuciones.has(executionId)) return;
  if (executionId) trade.idsEjecuciones.add(executionId);
  const quantity = numero(execution.payload.quantity);
  const price = numero(execution.payload.price);
  const action = String(execution.payload.orderAction ?? "").toLowerCase();
  const sign = action === "buy" || action === "buytocover" ? 1 : action === "sell" || action === "sellshort" ? -1 : 0;
  if (!execution.instrument || sign === 0 || quantity === null || !Number.isSafeInteger(quantity) || quantity <= 0
    || price === null || price <= 0) {
    trade.ejecucionesLegibles = false;
    return;
  }
  const net = (trade.netoEjecuciones.get(execution.instrument) ?? 0) + sign * quantity;
  trade.netoEjecuciones.set(execution.instrument, net);
  if (!trade.ultimaEjecucionAt || execution.occurred_at >= trade.ultimaEjecucionAt) trade.ultimaEjecucionAt = execution.occurred_at;
  // Las ejecuciones son el dato verdadero: abren la posición aunque Ninja no mande el aviso.
  if (net !== 0) {
    trade.vioPosicionAbierta = true;
    trade.direccion ??= sign > 0 ? "Long" : "Short";
    trade.quantity = Math.max(trade.quantity, Math.abs(net));
    trade.planoAt = null;
    trade.saldoFinal = null;
  }
}

/** Un aviso Flat que falta o llega viejo no puede pesar más que las ejecuciones completas.
 * Si cada instrumento suma 0 y después de la última ejecución hay un saldo plano, el
 * trade está cerrado como si Ninja lo hubiera avisado: se asienta en la ventana normal y
 * un aviso posterior de posición abierta lo reabre. */
function recuperarCierreFaltante(trade: TradeEnCurso, balance: FilaTelemetria) {
  if (trade.planoAt || !trade.vioPosicionAbierta || !trade.ejecucionesLegibles || !trade.ultimaEjecucionAt) return;
  if ([...trade.netoEjecuciones.values()].some((quantity) => quantity !== 0)) return;
  if ([...trade.instrumentos].some((instrument) => !trade.netoEjecuciones.has(instrument))) return;
  const settled = efectivoAsentado(balance);
  if (numero(balance.payload.unrealizedProfitLoss) !== 0
    || numero(balance.payload.netLiquidation) === null || settled === null) return;
  trade.planoAt = trade.ultimaEjecucionAt;
  trade.saldoFinal = settled;
}

/**
 * A veces NinjaTrader pierde las ejecuciones de cierre o el aviso Flat. Si las lecturas
 * del broker después del último evento muestran que no hay posición abierta, el trade
 * está plano desde la primera de ellas, con el último efectivo.
 */
function saldoPlanoFinal(trade: TradeEnCurso): { since: string; cash: number } | null {
  const readings = lecturasPlanasFinales(trade);
  return readings ? { since: readings[0].occurred_at, cash: numero(readings.at(-1)!.payload.cashValue)! } : null;
}

/** Las últimas lecturas de saldo seguidas, sin ejecuciones ni posiciones en medio, en las que el broker está plano. */
function lecturasPlanasFinales(trade: TradeEnCurso): FilaTelemetria[] | null {
  if (!trade.vioPosicionAbierta) return null;
  const isFlat = (fila: FilaTelemetria) => fila.event_type === "balance" && numero(fila.payload.unrealizedProfitLoss) === 0
    && numero(fila.payload.cashValue) !== null
    && (fila.payload.reconnect === true || numero(fila.payload.cashValue) === numero(fila.payload.netLiquidation));
  let first = trade.filas.length;
  while (first > 0 && isFlat(trade.filas[first - 1])) first -= 1;
  return first < trade.filas.length ? trade.filas.slice(first) : null;
}

/**
 * Un trade al que le falta el aviso de cierre termina cuando el broker queda plano
 * y quieto `ventanaCierrePorQuietudMs`. Cierra con el saldo de esa ventana: lo que cambie
 * después (un depósito, por ejemplo) ya no es parte del trade.
 */
function cierrePorQuietud(trade: TradeEnCurso, at: number): { planoAt: string; saldoFinal: number; asentadoAt: string } | null {
  const readings = lecturasPlanasFinales(trade);
  if (!readings) return null;
  const since = Date.parse(readings[0].occurred_at);
  if (at - since < ventanaCierrePorQuietudMs) return null;
  const inWindow = readings.filter((fila) => Date.parse(fila.occurred_at) <= since + ventanaCierrePorQuietudMs);
  return {
    planoAt: readings[0].occurred_at,
    saldoFinal: numero(inWindow.at(-1)!.payload.cashValue)!,
    asentadoAt: new Date(since + ventanaCierrePorQuietudMs).toISOString(),
  };
}

/**
 * Al reconectar, Ninja manda lecturas con Net Liquidation en 0 (a veces también el
 * efectivo). Sin efectivo no dicen nada y se descartan. Con efectivo, el efectivo es
 * real pero no se sabe si hay una posición abierta: Net Liquidation queda desconocido
 * y la lectura se marca como de reconexión.
 */
function normalizarLectura(fila: FilaTelemetria): FilaTelemetria | null {
  if (fila.event_type !== "balance") return fila;
  const cashValue = numero(fila.payload.cashValue);
  const netLiquidation = numero(fila.payload.netLiquidation);
  if (!cashValue && !netLiquidation) return null;
  if (netLiquidation === 0) return { ...fila, payload: { ...fila.payload, netLiquidation: null, reconnect: true } };
  return fila;
}

const ordenDe = (ejecucion: FilaTelemetria | undefined) => typeof ejecucion?.payload.orderId === "string" ? ejecucion.payload.orderId : null;
const enCentavos = (value: unknown) => Math.round(Number(value) * 100);

/**
 * Un depósito o retiro que se acreditó con el trade abierto. Hacen falta las dos pruebas: entre el
 * saldo inicial y el final el efectivo se movió distinto que el P&L realizado de Ninja, y se vio el
 * salto de efectivo, por ese mismo importe, sin que el realizado cambiara. Las comisiones también
 * mueven uno antes que el otro, pero al final se compensan.
 */
function buscarDineroEnMedio(trade: TradeEnCurso): Trade["dineroEnMedio"] {
  const inicial = trade.lecturaInicial;
  if (!inicial || trade.saldoFinal === null || enCentavos(inicial.payload.cashValue) !== enCentavos(trade.saldoInicial)) return null;
  const lecturas = [inicial, ...trade.filas].filter((f) => f.event_type === "balance"
    && numero(f.payload.cashValue) !== null && numero(f.payload.realizedProfitLoss) !== null);
  const ultima = lecturas.findLastIndex((f) => enCentavos(f.payload.cashValue) === enCentavos(trade.saldoFinal));
  // Ninja reinicia el realizado en el corte del día: de un día a otro no se puede comparar.
  if (ultima < 1 || lecturas[0] !== inicial || diaDeTrading(inicial.occurred_at) !== diaDeTrading(lecturas[ultima].occurred_at)) return null;
  const cambio = (campo: string, desde: number, hasta: number) => enCentavos(lecturas[hasta].payload[campo]) - enCentavos(lecturas[desde].payload[campo]);
  const realizado = cambio("realizedProfitLoss", 0, ultima);
  const centavos = cambio("cashValue", 0, ultima) - realizado;
  // Todo trade paga comisión: si el realizado no se movió, este proveedor no lo informa y no prueba nada.
  if (centavos === 0 || realizado === 0) return null;
  for (let i = 1; i <= ultima; i += 1)
    if (cambio("cashValue", i - 1, i) === centavos && cambio("realizedProfitLoss", i - 1, i) === 0) return { at: lecturas[i].occurred_at, monto: centavos / 100 };
  return null;
}

function terminar(trade: TradeEnCurso, asentadoAt: string | null): Trade {
  const estado = asentadoAt ? "closed" : trade.planoAt ? "settling" : "open";
  const dineroEnMedio = buscarDineroEnMedio(trade);
  const resultado = trade.saldoInicial !== null && trade.saldoFinal !== null
    ? Math.round((trade.saldoFinal - trade.saldoInicial - (dineroEnMedio?.monto ?? 0)) * 100) / 100
    : null;
  return {
    accountName: trade.accountName,
    saldoFinal: trade.saldoFinal,
    connectionName: trade.connectionName,
    direccion: trade.direccion,
    cantidadEjecuciones: trade.cantidadEjecuciones,
    planoAt: trade.planoAt,
    instrumentos: [...trade.instrumentos],
    ultimoEventoAt: trade.ultimoEventoAt,
    minimoNetLiq: trade.minimoNetLiq,
    minimoNetLiqAt: trade.minimoNetLiqAt,
    abiertoAt: trade.abiertoAt,
    saldoInicial: trade.saldoInicial,
    eventoAperturaId: trade.eventoAperturaId,
    quantity: trade.quantity,
    resultado,
    asentadoAt,
    estado,
    orden: ordenDe(trade.filas.find((f) => f.event_type === "execution")),
    dineroEnMedio,
  };
}

type CicloCerrado = Readonly<{
  direccion: "Long" | "Short";
  ejecuciones: readonly FilaTelemetria[];
  planoAt: string;
  instrument: string;
  abiertoAt: string;
  eventoAperturaId: number;
  quantity: number;
}>;

const valoresPorPunto: Readonly<Record<string, number>> = {
  ES: 50,
  MES: 5,
  MNQ: 2,
  NQ: 20,
  RTY: 50,
  M2K: 5,
};

function valorPorPunto(instrument: string): number | null {
  const symbol = instrument.trim().toUpperCase().split(/\s+/u)[0];
  return valoresPorPunto[symbol] ?? null;
}

function ciclosCerrados(filas: readonly FilaTelemetria[]): CicloCerrado[] {
  const ordenadas = [...filas].sort((left, right) => left.id - right.id);
  const pendingExecutions = new Map<string, FilaTelemetria[]>();
  const cycles: CicloCerrado[] = [];
  let active: {
    direccion: "Long" | "Short";
    ejecuciones: FilaTelemetria[];
    instrument: string;
    abiertoAt: string;
    eventoAperturaId: number;
    quantity: number;
  } | null = null;

  for (const fila of ordenadas) {
    if (fila.event_type === "execution" && fila.instrument) {
      pendingExecutions.set(fila.instrument, [
        ...(pendingExecutions.get(fila.instrument) ?? []),
        fila,
      ]);
      continue;
    }
    if (fila.event_type !== "position" || !fila.instrument) continue;

    const queued = pendingExecutions.get(fila.instrument) ?? [];
    pendingExecutions.set(fila.instrument, []);
    const direccion = fila.payload.marketPosition;
    const quantity = numero(fila.payload.quantity) ?? 0;
    if ((direccion === "Long" || direccion === "Short") && quantity > 0) {
      if (!active) {
        active = {
          direccion,
          ejecuciones: [...queued],
          instrument: fila.instrument,
          abiertoAt: fila.occurred_at,
          eventoAperturaId: fila.id,
          quantity,
        };
      } else if (active.instrument === fila.instrument) {
        active.ejecuciones.push(...queued);
        active.quantity = Math.max(active.quantity, quantity);
      }
      continue;
    }
    if (direccion === "Flat" && active?.instrument === fila.instrument) {
      active.ejecuciones.push(...queued);
      cycles.push({ ...active, planoAt: fila.occurred_at });
      active = null;
    }
  }
  return cycles;
}

function separarGiros(
  trade: Trade,
  filas: readonly FilaTelemetria[],
): Trade[] {
  if (trade.estado !== "closed" || trade.saldoInicial === null
    || trade.saldoFinal === null || trade.resultado === null
    || trade.instrumentos.length !== 1 || trade.dineroEnMedio) return [trade];

  // Cada ciclo de plano a plano es un trade, en cualquier dirección: un reingreso
  // dentro de la espera de asentamiento (otra cobertura, ráfaga del copiador) no se
  // junta con el trade anterior.
  const cycles = ciclosCerrados(filas);
  if (cycles.length < 2) return [trade];
  // Con avisos de posición tardíos o faltantes, algunas ejecuciones quedan fuera de todo
  // ciclo; separar cargaría su resultado a los otros ciclos. Se deja el total junto.
  const assignedFills = cycles.reduce((total, cycle) => total + cycle.ejecuciones.length, 0);
  if (assignedFills !== filas.filter((fila) => fila.event_type === "execution").length) return [trade];

  const grossCents = cycles.map((cycle) => {
    const pointValue = valorPorPunto(cycle.instrument);
    if (pointValue === null || cycle.ejecuciones.length < 2) return null;
    let bought = 0, sold = 0, boughtValue = 0, soldValue = 0;
    for (const execution of cycle.ejecuciones) {
      const price = numero(execution.payload.price);
      const quantity = numero(execution.payload.quantity);
      const action = String(execution.payload.orderAction ?? "").toLowerCase();
      if (price === null || quantity === null || quantity <= 0) return null;
      if (action === "buy" || action === "buytocover") { bought += quantity; boughtValue += price * quantity; }
      else if (action === "sell" || action === "sellshort") { sold += quantity; soldValue += price * quantity; }
      else return null;
    }
    // Un ciclo de plano a plano compra y vende la misma cantidad; si no, se deja el total junto.
    if (bought !== sold) return null;
    return Math.round((soldValue - boughtValue) * pointValue * 100);
  });
  if (grossCents.some((value) => value === null)) return [trade];

  const operationResultCents = Math.round(trade.resultado * 100);
  const totalGrossCents = grossCents.reduce<number>((total, value) => total + (value ?? 0), 0);
  const totalCostsCents = totalGrossCents - operationResultCents;
  // Sólo se separa cuando el neto puede explicarse como P&L bruto menos costos.
  // Ante telemetría incompleta se conserva el agregado para evitar inventar saldos.
  if (totalCostsCents < 0) return [trade];

  const weights = cycles.map((cycle) => cycle.ejecuciones.reduce((total, execution) =>
    total + (numero(execution.payload.quantity) ?? 0), 0));
  const totalWeight = weights.reduce((total, weight) => total + weight, 0);
  if (totalWeight <= 0) return [trade];

  let allocatedCostsCents = 0;
  let runningBalanceCents = Math.round(trade.saldoInicial * 100);
  return cycles.map((cycle, index) => {
    const costCents = index === cycles.length - 1
      ? totalCostsCents - allocatedCostsCents
      : Math.round(totalCostsCents * weights[index] / totalWeight);
    allocatedCostsCents += costCents;
    const resultCents = (grossCents[index] ?? 0) - costCents;
    const openingBalanceCents = runningBalanceCents;
    runningBalanceCents += resultCents;
    const containsMinimum = trade.minimoNetLiqAt !== null
      && trade.minimoNetLiqAt >= cycle.abiertoAt
      && trade.minimoNetLiqAt <= cycle.planoAt;
    return {
      accountName: trade.accountName,
      saldoFinal: runningBalanceCents / 100,
      connectionName: trade.connectionName,
      direccion: cycle.direccion,
      cantidadEjecuciones: cycle.ejecuciones.length,
      planoAt: cycle.planoAt,
      instrumentos: [cycle.instrument],
      ultimoEventoAt: cycle.planoAt,
      minimoNetLiq: containsMinimum ? trade.minimoNetLiq : null,
      minimoNetLiqAt: containsMinimum ? trade.minimoNetLiqAt : null,
      abiertoAt: cycle.abiertoAt,
      saldoInicial: openingBalanceCents / 100,
      eventoAperturaId: cycle.eventoAperturaId,
      quantity: cycle.quantity,
      resultado: resultCents / 100,
      asentadoAt: trade.asentadoAt,
      estado: "closed" as const,
      orden: ordenDe(cycle.ejecuciones[0]),
      dineroEnMedio: null,
    };
  });
}

function terminarYSeparar(trade: TradeEnCurso, asentadoAt: string | null) {
  return separarGiros(terminar(trade, asentadoAt), trade.filas);
}

/** No hay ninguna ejecución ni posición en el intervalo que sigue a la fila. */
function sinActividadDespues(filas: readonly FilaTelemetria[], index: number, windowMs: number) {
  const until = Date.parse(filas[index].occurred_at) + windowMs;
  for (let next = index + 1; next < filas.length && Date.parse(filas[next].occurred_at) < until; next += 1)
    if (filas[next].event_type !== "balance") return false;
  return true;
}

export function armarTradesDeCuenta(
  filas: readonly FilaTelemetria[],
  now = new Date(),
  saldoInicialRespaldo: number | null = null,
): Trade[] {
  const ordenadas = filas.map(normalizarLectura).filter((fila) => fila !== null).sort((left, right) =>
    left.occurred_at.localeCompare(right.occurred_at) || left.id - right.id,
  );
  const trades: Trade[] = [];
  let previousBalance: number | null = saldoInicialRespaldo;
  let previousObserved = false;
  let previousReading: FilaTelemetria | null = null;
  let current: TradeEnCurso | null = null;

  for (let indiceFila = 0; indiceFila < ordenadas.length; indiceFila += 1) {
    const fila = ordenadas[indiceFila];
    const rowTime = Date.parse(fila.occurred_at);
    if (current?.planoAt && current.saldoFinal !== null
      && rowTime - Date.parse(current.ultimoEventoAt) >= ventanaAsentamientoMs) {
      const asentadoAt = new Date(Date.parse(current.ultimoEventoAt) + ventanaAsentamientoMs).toISOString();
      previousBalance = current.saldoFinal;
      previousObserved = true;
      previousReading = current.filas.findLast((f) => f.event_type === "balance") ?? null;
      trades.push(...terminarYSeparar(current, asentadoAt));
      current = null;
    }
    const quiet = current && !current.planoAt ? cierrePorQuietud(current, rowTime) : null;
    if (current && quiet) {
      previousBalance = saldoPlanoFinal(current)!.cash;
      previousObserved = true;
      previousReading = current.filas.findLast((f) => f.event_type === "balance") ?? null;
      trades.push(...terminarYSeparar({ ...current, planoAt: quiet.planoAt, saldoFinal: quiet.saldoFinal }, quiet.asentadoAt));
      current = null;
    }

    if (!current && fila.event_type === "balance") {
      // Una reconexión con la posición ya abierta trae enseguida su aviso de posición:
      // ese efectivo ya tiene descontada la comisión de entrada y no es el saldo previo.
      const reconnectAtRest = fila.payload.reconnect === true && sinActividadDespues(ordenadas, indiceFila, ventanaAsentamientoMs);
      const settled = reconnectAtRest ? numero(fila.payload.cashValue) : efectivoAsentado(fila);
      if (settled !== null) { previousObserved = true; previousReading = fila; }
      previousBalance = settled ?? previousBalance ?? numero(fila.payload.cashValue);
      continue;
    }
    if (!current && esEjecucionDeCierre(fila)
      && !cierreAbrePosicion(fila, indiceFila, ordenadas)) continue;
    if (!current && fila.event_type !== "execution" && !esPosicionAbierta(fila)) continue;

    if (!current) {
      current = {
        accountName: fila.account_name,
        saldoFinal: null,
        connectionName: fila.connection_name,
        direccion: null,
        cantidadEjecuciones: 0,
        idsEjecuciones: new Set<string>(),
        netoEjecuciones: new Map<string, number>(),
        ejecucionesLegibles: true,
        planoAt: null,
        instrumentos: new Set<string>(),
        ultimoEventoAt: fila.occurred_at,
        ultimaEjecucionAt: null,
        minimoNetLiq: null,
        minimoNetLiqAt: null,
        abiertoAt: fila.occurred_at,
        saldoInicial: previousBalance,
        saldoInicialObservado: previousObserved,
        eventoAperturaId: fila.id,
        quantity: 0,
        posiciones: new Map<string, boolean>(),
        filas: [],
        vioPosicionAbierta: false,
        lecturaInicial: previousReading,
      };
    }

    current.filas.push(fila);
    current.ultimoEventoAt = fila.occurred_at;
    if (fila.instrument) current.instrumentos.add(fila.instrument);
    if (fila.event_type === "execution") {
      current.cantidadEjecuciones += 1;
      sumarEjecucion(current, fila);
    }

    if (fila.event_type === "position" && fila.instrument) {
      const open = esPosicionAbierta(fila);
      current.posiciones.set(fila.instrument, open);
      if (open) {
        const direccion = fila.payload.marketPosition;
        if (direccion === "Long" || direccion === "Short") {
          current.direccion ??= direccion;
        }
        current.quantity = Math.max(current.quantity, Number(fila.payload.quantity));
        current.vioPosicionAbierta = true;
        current.planoAt = null;
        current.saldoFinal = null;
      } else if (current.vioPosicionAbierta && [...current.posiciones.values()].every((value) => !value)) {
        current.planoAt = fila.occurred_at;
      }
    }

    if (fila.event_type === "balance") {
      const cashValue = numero(fila.payload.cashValue);
      const netLiquidation = numero(fila.payload.netLiquidation);
      const unrealizedProfitLoss = numero(fila.payload.unrealizedProfitLoss);
      const fillsOpen = [...current.netoEjecuciones.values()].some((quantity) => quantity !== 0)
        || (!current.ejecucionesLegibles && current.cantidadEjecuciones > 0);
      if (!current.saldoInicialObservado && current.posiciones.size === 0 && fillsOpen && netLiquidation !== null && unrealizedProfitLoss === 0) {
        // Algunos proveedores descuentan la comisión de entrada antes de emitir
        // la primera posición. En ese instante el Net Liquidation todavía conserva
        // el saldo anterior al trade y es una referencia más completa que CashValue.
        current.saldoInicial = current.saldoInicial === null
          ? netLiquidation
          : Math.max(current.saldoInicial, netLiquidation);
      }
      if (netLiquidation !== null && (current.minimoNetLiq === null || netLiquidation < current.minimoNetLiq)) {
        current.minimoNetLiq = netLiquidation;
        current.minimoNetLiqAt = fila.occurred_at;
      }
      recuperarCierreFaltante(current, fila);
      if (current.planoAt && fila.occurred_at >= current.planoAt) current.saldoFinal = cashValue;
    }
  }

  if (current) {
    const quiet = current.planoAt ? null : cierrePorQuietud(current, now.getTime());
    if (quiet) {
      trades.push(...terminarYSeparar({ ...current, planoAt: quiet.planoAt, saldoFinal: quiet.saldoFinal }, quiet.asentadoAt));
      return trades;
    }
    const quietFlat = current.planoAt ? null : saldoPlanoFinal(current);
    if (quietFlat) {
      trades.push(...terminarYSeparar(current, null).map((trade) => ({ ...trade, planoQuietoDesde: quietFlat.since })));
      return trades;
    }
    const quietFor = now.getTime() - Date.parse(current.ultimoEventoAt);
    const asentadoAt = current.planoAt && current.saldoFinal !== null && quietFor >= ventanaAsentamientoMs
      ? new Date(Date.parse(current.ultimoEventoAt) + ventanaAsentamientoMs).toISOString()
      : null;
    trades.push(...terminarYSeparar(current, asentadoAt));
  }

  return trades;
}
