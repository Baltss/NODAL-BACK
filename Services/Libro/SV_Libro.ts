import type pg from 'pg';
import { detectarMovimientosDeDinero } from '../../Domain/Dinero/detectar-movimientos-de-dinero';
import { armarLibro } from '../../Domain/Libro/armar-libro';
import type { FilaTelemetria } from '../../Domain/Trades/estado-en-vivo';
import { eventosDeUsuario } from '../../Models/Ninja/MD_TB_NinjaEventos';
import { armarCoberturas } from '../Coberturas/SV_Coberturas';

/** Libro del titular calculado desde los datos crudos: trades, props sin broker y movimientos de dinero. */
export function armarLibroDelTitular(filas: readonly (FilaTelemetria & { conector_id?: string })[], ahora = new Date()) {
  const { coberturas, propsSinBroker, trades } = armarCoberturas(filas, ahora);
  const cuentasBroker = [...new Set(trades.filter((t) => t.rol === 'broker').map((t) => t.accountName))];
  const dinero = cuentasBroker.flatMap((cuenta) => detectarMovimientosDeDinero(cuenta, trades, filas));
  return { libro: armarLibro(coberturas, propsSinBroker, dinero), dinero, cuentasBroker };
}

export async function libroDeUsuario(pool: pg.Pool, usuarioId: string, desde: string, ahora = new Date()) {
  return armarLibroDelTitular(await eventosDeUsuario(pool, usuarioId, desde), ahora);
}
