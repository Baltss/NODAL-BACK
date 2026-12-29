import type { FilaTelemetria } from '../Trades/estado-en-vivo';
import type { Trade } from '../Trades/armar-trades';
import { diaDeTrading } from './dia-de-trading';

export type MovimientoDeDinero = Readonly<{
  cuenta: string;
  /** Cierre del trade anterior (o apertura del trade en medio del que pasó): identifica al movimiento, porque no cambia cuando llegan datos nuevos. */
  desde: string;
  /** Cuándo se vio el saldo nuevo. */
  at: string;
  /** Lo que se movió el efectivo sin que lo explique un trade. Positivo = entró plata. */
  efectivoCentavos: number;
  /** Parte del movimiento que explica el P&L realizado de Ninja: un trade que Ninja no informó. */
  tradeNoInformadoCentavos: number;
  tipo: 'deposito' | 'retiro' | 'trade_no_informado' | 'mixto';
}>;

/** Con lo que el trader dijo que fue: cuánto fue depósito o retiro, y cuánto trades que no llegaron. */
export type DineroDecidido = MovimientoDeDinero & Readonly<{
  registrado: Readonly<{ dineroCentavos: number; tradesCentavos: number }> | null;
  /** Lo que falta decir qué fue. Si el saldo se vuelve a mover después de registrarlo, solo la diferencia. */
  pendienteCentavos: number;
}>;

const centavos = (valor: number) => Math.round(valor * 100);
const numero = (valor: unknown) => (typeof valor === 'number' && Number.isFinite(valor) ? valor : null);

export type LecturaPlana = Readonly<{ at: string; cash: number; realizado: number | null }>;

/** Lecturas confiables con la cuenta plana: efectivo real, sin posición abierta, Net Liquidation informado. */
export function lecturasPlanas(filas: readonly FilaTelemetria[]): LecturaPlana[] {
  return filas
    .filter((f) => f.event_type === 'balance')
    .map((f) => ({ at: f.occurred_at, cash: numero(f.payload.cashValue), netLiq: numero(f.payload.netLiquidation),
      realizado: numero(f.payload.realizedProfitLoss), noRealizado: numero(f.payload.unrealizedProfitLoss) }))
    .filter((l) => l.cash !== null && l.netLiq !== null && l.netLiq > 0 && l.noRealizado === 0 && Math.abs(l.cash - l.netLiq) < 0.005)
    .sort((a, b) => a.at.localeCompare(b.at))
    .map(({ at, cash, realizado }) => ({ at, cash: cash!, realizado }));
}

/** Clasifica una diferencia de efectivo según cuánto explica el P&L realizado. */
function clasificar(efectivo: number, realizado: number): MovimientoDeDinero['tipo'] {
  if (efectivo !== 0 && realizado === efectivo) return 'trade_no_informado';
  if (realizado !== 0) return 'mixto';
  return efectivo > 0 ? 'deposito' : 'retiro';
}

/**
 * Entre un trade y el siguiente de la misma cuenta broker el saldo no debería moverse.
 * Si se mueve: lo que explica el P&L realizado (sumado dentro de cada día de trading,
 * porque Ninja lo reinicia a las 17:00 NY) es un trade no informado; el resto es plata
 * que entró o salió. Lo que se movió con un trade abierto ya viene separado en el trade.
 */
export function detectarMovimientosDeDinero(cuenta: string, trades: readonly Trade[], lecturas: readonly LecturaPlana[]): MovimientoDeDinero[] {
  const cerrados = trades.filter((t) => t.accountName === cuenta && t.estado === 'closed' && t.saldoInicial !== null && t.saldoFinal !== null)
    .sort((a, b) => a.abiertoAt.localeCompare(b.abiertoAt));
  const tramos: { desde: string; hasta: string; inicio: number; fin: number }[] = [];
  for (const [i, trade] of cerrados.entries()) {
    const anterior = cerrados[i - 1];
    if (anterior) tramos.push({ desde: anterior.planoAt ?? anterior.ultimoEventoAt, hasta: trade.abiertoAt, inicio: anterior.saldoFinal!, fin: trade.saldoInicial! });
  }
  const ultimo = cerrados.at(-1);
  const ultimaLectura = lecturas.at(-1);
  if (ultimo && ultimaLectura && ultimaLectura.at > (ultimo.asentadoAt ?? ultimo.ultimoEventoAt))
    tramos.push({ desde: ultimo.planoAt ?? ultimo.ultimoEventoAt, hasta: ultimaLectura.at, inicio: ultimo.saldoFinal!, fin: ultimaLectura.cash });

  const enMedio = cerrados.flatMap(({ abiertoAt, dineroEnMedio: d }): MovimientoDeDinero[] => d
    ? [{ cuenta, desde: abiertoAt, at: d.at, efectivoCentavos: centavos(d.monto), tradeNoInformadoCentavos: 0, tipo: d.monto > 0 ? 'deposito' : 'retiro' }] : []);
  return [...enMedio, ...tramos.flatMap((tramo): MovimientoDeDinero[] => {
    const efectivo = centavos(tramo.fin) - centavos(tramo.inicio);
    if (efectivo === 0) return [];
    const enTramo = lecturas.filter((l) => l.at >= tramo.desde && l.at <= tramo.hasta);
    let realizado = 0;
    for (let i = 1; i < enTramo.length; i += 1) {
      const [a, b] = [enTramo[i - 1], enTramo[i]];
      if (a.realizado === null || b.realizado === null) continue;
      // Ninja reinicia el realizado al empezar el día: lo de antes del corte no se puede restar.
      realizado += diaDeTrading(a.at) === diaDeTrading(b.at) ? centavos(b.realizado) - centavos(a.realizado) : centavos(b.realizado);
    }
    // La primera lectura desde la que el saldo ya no cambió; si no hay, la apertura del trade siguiente.
    const ultimaDistinta = enTramo.findLastIndex((l) => centavos(l.cash) !== centavos(tramo.fin));
    const at = enTramo[ultimaDistinta + 1]?.at ?? tramo.hasta;
    return [{ cuenta, desde: tramo.desde, at, efectivoCentavos: efectivo - realizado,
      tradeNoInformadoCentavos: realizado, tipo: clasificar(efectivo, realizado) }];
  })];
}
