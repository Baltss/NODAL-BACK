import type pg from 'pg';
import { buildNinjaTechnicalOperations, type NinjaTechnicalOperation } from '../../Domain/Trades/technical-operation';
import type { NinjaTelemetryRow } from '../../Domain/Trades/operation-probe';
import { eventosDeUsuario } from '../../Models/Ninja/MD_TB_NinjaEventos';

/**
 * Arma los trades de cada cuenta. La cuenta se identifica solo por su número:
 * si NinjaTrader le cambia el nombre a la conexión, sigue siendo la misma cuenta.
 */
export function armarTrades(filas: readonly NinjaTelemetryRow[], ahora = new Date()): NinjaTechnicalOperation[] {
  const porCuenta = new Map<string, NinjaTelemetryRow[]>();
  for (const fila of filas) {
    const lista = porCuenta.get(fila.account_name) ?? [];
    lista.push(fila);
    porCuenta.set(fila.account_name, lista);
  }
  return [...porCuenta.values()]
    .flatMap((lista) => buildNinjaTechnicalOperations(lista, ahora))
    .sort((a, b) => a.openedAt.localeCompare(b.openedAt) || a.accountName.localeCompare(b.accountName));
}

export async function tradesDeUsuario(pool: pg.Pool, usuarioId: string, desde: string, ahora = new Date()) {
  return armarTrades(await eventosDeUsuario(pool, usuarioId, desde), ahora);
}
