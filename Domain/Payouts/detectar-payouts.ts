import { detectarMovimientosDeDinero, type LecturaPlana } from '../Dinero/detectar-movimientos-de-dinero';
import type { Trade } from '../Trades/armar-trades';

export type PropuestaDePayout = Readonly<{
  cuenta: string;
  /** Cierre del último trade antes de la bajada: identifica al payout. En uno cargado a mano, cuándo llegó. */
  desde: string;
  /** Cuándo se vio la bajada de saldo. */
  at: string;
  /** Lo que salió de la cuenta; en uno cargado a mano, lo que llegó. */
  montoCentavos: number;
  /** Lo cargó el trader: Ninja no mostró ninguna bajada (un pase a Live, por ejemplo). */
  manual?: true;
}>;

/** Con la decisión del trader. recibidoCentavos: lo que llegó, después del porcentaje de la firma y las comisiones. */
export type PayoutDecidido = PropuestaDePayout & Readonly<{ confirmado: boolean; recibidoCentavos: number }>;

/**
 * Payouts de una cuenta Funded. El saldo de una cuenta de fondeo solo se mueve con trades: si baja sin
 * uno que lo explique, se propone como payout y el trader lo confirma o lo descarta.
 */
export const detectarPayouts = (cuenta: string, trades: readonly Trade[], lecturas: readonly LecturaPlana[]): PropuestaDePayout[] =>
  detectarMovimientosDeDinero(cuenta, trades, lecturas).filter((m) => m.efectivoCentavos < 0)
    .sort((a, b) => a.desde.localeCompare(b.desde)).map((m) => ({ cuenta, desde: m.desde, at: m.at, montoCentavos: -m.efectivoCentavos }));
