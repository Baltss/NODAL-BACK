import { detectarMovimientosDeDinero } from '../Dinero/detectar-movimientos-de-dinero';
import { diaDeTrading } from '../Dinero/dia-de-trading';
import type { Trade } from '../Trades/armar-trades';
import type { FilaTelemetria } from '../Trades/estado-en-vivo';

export type PropuestaDePayout = Readonly<{
  cuenta: string;
  /** Cierre del último trade antes de la bajada: identifica al payout. */
  desde: string;
  /** Cuándo se vio la bajada de saldo. */
  at: string;
  montoCentavos: number;
  diasGanadores: number;
  /** Se cumplen las dos reglas: bajó sin trades y hubo 5 días ganadores desde el pase o el último payout. */
  cumpleRegla: boolean;
}>;

/** Con la decisión del trader. recibidoCentavos: lo que llegó, después del porcentaje de la firma y las comisiones. */
export type PayoutDecidido = PropuestaDePayout & Readonly<{ confirmado: boolean; recibidoCentavos: number }>;

/** Regla de la firma: días ganadores necesarios entre payouts. */
export const DIAS_GANADORES_PARA_PAYOUT = 5;
/** shortcut: un día ganador es cualquier día con resultado > 0; si la firma exige un mínimo por día, va acá. */
const MINIMO_DIA_GANADOR_CENTAVOS = 0;

/** Días de trading con resultado positivo de la cuenta en el intervalo (desde, hasta]. */
function diasGanadores(trades: readonly Trade[], desde: string, hasta: string) {
  const porDia = new Map<string, number>();
  for (const t of trades) {
    const cierre = t.planoAt ?? t.ultimoEventoAt;
    if (t.resultado === null || cierre <= desde || cierre > hasta) continue;
    const dia = diaDeTrading(cierre);
    porDia.set(dia, (porDia.get(dia) ?? 0) + Math.round(t.resultado * 100));
  }
  return [...porDia.values()].filter((total) => total > MINIMO_DIA_GANADOR_CENTAVOS).length;
}

/**
 * Payouts de una cuenta Funded. El saldo de una cuenta de fondeo solo se mueve con
 * trades: si baja sin un trade desde el último, es un payout, siempre que desde el pase
 * a Funded (o el último payout) haya habido 5 días ganadores. Si no se cumple, se informa
 * igual para que el trader lo revise. El trader confirma cada payout.
 */
export function detectarPayouts(cuenta: string, fundedDesde: string, trades: readonly Trade[], filas: readonly FilaTelemetria[]): PropuestaDePayout[] {
  const bajadas = detectarMovimientosDeDinero(cuenta, trades, filas)
    .filter((m) => m.efectivoCentavos < 0)
    .sort((a, b) => a.desde.localeCompare(b.desde));
  const propias = trades.filter((t) => t.accountName === cuenta);
  const propuestas: PropuestaDePayout[] = [];
  let desde = fundedDesde;
  for (const bajada of bajadas) {
    const dias = diasGanadores(propias, desde, bajada.desde);
    const cumpleRegla = dias >= DIAS_GANADORES_PARA_PAYOUT;
    propuestas.push({ cuenta, desde: bajada.desde, at: bajada.at, montoCentavos: -bajada.efectivoCentavos, diasGanadores: dias, cumpleRegla });
    // Después de un payout, los días ganadores se cuentan de nuevo.
    if (cumpleRegla) desde = bajada.at;
  }
  return propuestas;
}
