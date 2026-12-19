import { redondearComoPlanilla } from "../Libro/repartir-resultado";
import type { Trade } from "../Trades/armar-trades";

export type TradeClasificado = Trade & Readonly<{
  cuentaId: string | null;
  rol: "broker" | "prop";
  conectorOrigenId?: string;
  /** La PC (instalación del conector) que mandó el evento, nunca el destino contable. */
  pcId?: string | null;
}>;

export type Cobertura = Readonly<{
  broker: TradeClasificado;
  resultadoBrokerEnCentavos: number;
  repartidoEnCentavos: number;
  props: ReadonlyArray<TradeClasificado & Readonly<{ resultadoBrokerRepartidoEnCentavos: number }>>;
  diferenciaRedondeoEnCentavos: number;
  estado: "conflict" | "ready" | "unmatched";
}>;

// El copiador puede informar la apertura prop algunos segundos después que la
// cobertura aun cuando pertenecen al mismo disparo operativo.
const toleranciaAperturaPorDefectoMs = 20_000;
const toleranciaCierrePorDefectoMs = 2_000;

function mismaPC(left: TradeClasificado, right: TradeClasificado) {
  return Boolean(left.pcId && left.pcId === right.pcId);
}

function alineadosEnElTiempo(
  left: Trade,
  right: Trade,
  toleranciaAperturaMs: number,
) {
  // Los avisos de cierre pueden llegar tarde; lo que tiene que solaparse son las posiciones.
  const leftEnd = Date.parse(left.planoAt ?? left.ultimoEventoAt);
  const rightEnd = Date.parse(right.planoAt ?? right.ultimoEventoAt);
  if (Math.max(Date.parse(left.abiertoAt), Date.parse(right.abiertoAt)) > Math.min(leftEnd, rightEnd)) return false;
  if (Math.abs(Date.parse(left.abiertoAt) - Date.parse(right.abiertoAt)) <= toleranciaAperturaMs) {
    return true;
  }
  return left.asentadoAt !== null && right.asentadoAt !== null &&
    Math.abs(Date.parse(left.asentadoAt) - Date.parse(right.asentadoAt)) <= toleranciaCierrePorDefectoMs;
}

function opuestas(left: Trade["direccion"], right: Trade["direccion"]) {
  return (left === "Long" && right === "Short") || (left === "Short" && right === "Long");
}

function instrumentoParaCobertura(instrument: string) {
  const normalized = instrument.trim().toUpperCase().replace(/\s+/g, " ");
  const [root, ...contract] = normalized.split(" ");
  const normalizedRoot = root === "NQ" || root === "MNQ" ? "NQ" : root;
  return [normalizedRoot, ...contract].join(" ");
}

function instrumentoCompatible(left: Trade, right: Trade) {
  return left.instrumentos.length === 1 &&
    right.instrumentos.length === 1 &&
    instrumentoParaCobertura(left.instrumentos[0]) ===
      instrumentoParaCobertura(right.instrumentos[0]);
}

function claveLogicaProp(trade: TradeClasificado, index: number) {
  return trade.cuentaId === null ? `technical:${index}` : `cuenta:${trade.cuentaId}`;
}

export function contarPropsDelBroker(
  trades: readonly TradeClasificado[],
  broker: TradeClasificado,
  toleranciaAperturaMs = toleranciaAperturaPorDefectoMs,
): number {
  return new Set(trades.flatMap((trade, index) =>
    trade.rol === "prop" &&
      mismaPC(trade, broker) &&
      alineadosEnElTiempo(trade, broker, toleranciaAperturaMs) &&
      opuestas(trade.direccion, broker.direccion) &&
      instrumentoCompatible(trade, broker)
      ? [claveLogicaProp(trade, index)]
      : [],
  )).size;
}

export function emparejarBrokerYProps(
  trades: readonly TradeClasificado[],
  toleranciaAperturaMs = toleranciaAperturaPorDefectoMs,
): Cobertura[] {
  const closed = trades.filter((trade) => trade.estado === "closed");
  const brokers = closed.filter((trade) => trade.rol === "broker");
  const compatible = (prop: TradeClasificado, broker: TradeClasificado) =>
    prop.rol === "prop" && mismaPC(prop, broker) && alineadosEnElTiempo(prop, broker, toleranciaAperturaMs) &&
    opuestas(prop.direccion, broker.direccion) && instrumentoCompatible(prop, broker);
  const sameBrokerObservation = (a: TradeClasificado, b: TradeClasificado) =>
    a.accountName === b.accountName && a.direccion === b.direccion && a.quantity === b.quantity &&
    a.resultado === b.resultado && a.instrumentos.join() === b.instrumentos.join() &&
    Math.abs(Date.parse(a.abiertoAt) - Date.parse(b.abiertoAt)) <= 5_000;

  return brokers.map((broker) => {
    const technicalCandidates = closed
      .map((trade, index) => ({ index, trade }))
      .filter(({ trade }) =>
        trade.rol === "prop" &&
        mismaPC(trade, broker) &&
        alineadosEnElTiempo(trade, broker, toleranciaAperturaMs) &&
        opuestas(trade.direccion, broker.direccion) &&
        instrumentoCompatible(trade, broker),
      );
    const logicalAccounts = new Set<string>();
    const candidates = technicalCandidates.filter(({ index, trade }) => {
      const key = claveLogicaProp(trade, index);
      if (logicalAccounts.has(key)) return false;
      logicalAccounts.add(key);
      return true;
    });
    const resultado = broker.resultado === null ? null : redondearComoPlanilla(broker.resultado * 100);
    const ambiguous = technicalCandidates.some(({ trade }) => brokers.some((other) =>
      other !== broker && !sameBrokerObservation(other, broker) && compatible(trade, other)));
    // No saber de qué PC vino un trade no prueba que el broker operó sin cobertura,
    // ni permite asentar solo las props cuyo origen sí se conoce.
    const missingOrigin = !broker.pcId || closed.some((trade) =>
      trade.rol === "prop" && !trade.pcId &&
      alineadosEnElTiempo(trade, broker, toleranciaAperturaMs) &&
      opuestas(trade.direccion, broker.direccion) && instrumentoCompatible(trade, broker));
    const conflict = missingOrigin || ambiguous || broker.instrumentos.length !== 1 || broker.direccion === null || broker.quantity <= 0;
    if (candidates.length === 0 || resultado === null || conflict) {
      return {
        broker,
        resultadoBrokerEnCentavos: resultado ?? 0,
        repartidoEnCentavos: 0,
        props: [],
        diferenciaRedondeoEnCentavos: resultado ?? 0,
        estado: conflict ? "conflict" as const : "unmatched" as const,
      };
    }

    // Dos conectores pueden observar la misma cuenta prop. Conservamos todas las
    // sesiones técnicas, pero la cuenta económica participa una sola vez.
    const perProp = redondearComoPlanilla(resultado / candidates.length);
    const props = candidates.map(({ trade }) => ({
      ...trade,
      resultadoBrokerRepartidoEnCentavos: perProp,
    }));
    const repartidoEnCentavos = perProp * props.length;
    return {
      broker,
      resultadoBrokerEnCentavos: resultado,
      repartidoEnCentavos,
      props,
      diferenciaRedondeoEnCentavos: repartidoEnCentavos - resultado,
      estado: "ready" as const,
    };
  });
}

export function conflictosDeCuentaBroker(
  trades: readonly TradeClasificado[],
): string[] {
  const active = trades.filter((trade) =>
    trade.rol === "broker" && trade.estado !== "closed",
  );
  const grouped = new Map<string, TradeClasificado[]>();
  for (const trade of active) {
    const key = `${trade.connectionName}\u0000${trade.accountName}`;
    grouped.set(key, [...(grouped.get(key) ?? []), trade]);
  }
  return [...grouped.entries()]
    .filter(([, accountOperations]) => accountOperations.length > 1)
    .map(([key]) => key);
}

/**
 * Trades prop cerrados sin un trade del broker que abra junto a ellos en ninguna PC
 * (un día operado sin cobertura), agrupados por PC y hora de apertura. Una persona
 * opera una computadora a la vez: alcanzan los eventos del propio trade para decidir
 * una vez asentado.
 */
export function buscarPropsSinBroker(
  trades: readonly TradeClasificado[],
  toleranciaAperturaMs = toleranciaAperturaPorDefectoMs,
): TradeClasificado[][] {
  const brokers = trades.filter((trade) => trade.rol === "broker");
  const groups: TradeClasificado[][] = [];
  for (const trade of trades
    .filter((candidate) => candidate.rol === "prop" && candidate.cuentaId && candidate.estado === "closed"
      && !brokers.some((broker) => Math.abs(Date.parse(broker.abiertoAt) - Date.parse(candidate.abiertoAt)) <= toleranciaAperturaMs))
    .sort((left, right) => left.abiertoAt.localeCompare(right.abiertoAt))) {
    const group = groups.find((candidate) => candidate[0].pcId === trade.pcId
      && Math.abs(Date.parse(candidate[0].abiertoAt) - Date.parse(trade.abiertoAt)) <= toleranciaAperturaMs);
    if (group) group.push(trade); else groups.push([trade]);
  }
  return groups;
}
