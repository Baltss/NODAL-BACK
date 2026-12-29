import { lecturasPlanas, type LecturaPlana } from '../../Domain/Dinero/detectar-movimientos-de-dinero';
import { armarTradesDeCuenta, type Trade } from '../../Domain/Trades/armar-trades';
import type { FilaTelemetria } from '../../Domain/Trades/estado-en-vivo';

/** Lo que dicen los eventos de una cuenta: es todo lo que usa el resto del sistema. */
export type DatosDeCuenta = Readonly<{ trades: readonly Trade[]; lecturas: readonly LecturaPlana[]; pcs: readonly string[] }>;

/**
 * Lee los eventos de cada cuenta. La cuenta se identifica solo por su número:
 * si NinjaTrader le cambia el nombre a la conexión, sigue siendo la misma cuenta.
 */
export function leerCuentas(filas: readonly (FilaTelemetria & { conector_id?: string })[], ahora = new Date()): Map<string, DatosDeCuenta> {
  const porCuenta = new Map<string, (FilaTelemetria & { conector_id?: string })[]>();
  for (const fila of filas) {
    const lista = porCuenta.get(fila.account_name) ?? [];
    lista.push(fila);
    porCuenta.set(fila.account_name, lista);
  }
  return new Map([...porCuenta].map(([cuenta, lista]) => [cuenta, { trades: armarTradesDeCuenta(lista, ahora), lecturas: lecturasPlanas(lista),
    pcs: [...new Set(lista.flatMap((f) => f.conector_id ?? []))] }]));
}

/** Los trades de todas las cuentas, por hora de apertura. */
export const enOrden = <T extends Trade>(trades: readonly T[]): T[] => [...trades].sort((a, b) => a.abiertoAt.localeCompare(b.abiertoAt) || a.accountName.localeCompare(b.accountName));
export const armarTrades = (filas: readonly FilaTelemetria[], ahora = new Date()): Trade[] => enOrden([...leerCuentas(filas, ahora).values()].flatMap((c) => c.trades));
