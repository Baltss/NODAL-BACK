import type pg from 'pg';
import { armarTradesDeCuenta, type Trade } from '../../Domain/Trades/armar-trades';
import type { FilaTelemetria } from '../../Domain/Trades/estado-en-vivo';
import { eventosDeUsuario } from '../../Models/Ninja/MD_TB_NinjaEventos';

/**
 * Arma los trades de cada cuenta. La cuenta se identifica solo por su número:
 * si NinjaTrader le cambia el nombre a la conexión, sigue siendo la misma cuenta.
 */
export function armarTrades(filas: readonly FilaTelemetria[], ahora = new Date()): Trade[] {
  const porCuenta = new Map<string, FilaTelemetria[]>();
  for (const fila of filas) {
    const lista = porCuenta.get(fila.account_name) ?? [];
    lista.push(fila);
    porCuenta.set(fila.account_name, lista);
  }
  return [...porCuenta.values()]
    .flatMap((lista) => armarTradesDeCuenta(lista, ahora))
    .sort((a, b) => a.abiertoAt.localeCompare(b.abiertoAt) || a.accountName.localeCompare(b.accountName));
}

export async function tradesDeUsuario(pool: pg.Pool, usuarioId: string, desde: string, ahora = new Date()) {
  return armarTrades(await eventosDeUsuario(pool, usuarioId, desde), ahora);
}
