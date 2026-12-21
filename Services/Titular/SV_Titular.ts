import type pg from 'pg';
import { detectarMovimientosDeDinero } from '../../Domain/Dinero/detectar-movimientos-de-dinero';
import { armarIncidencias } from '../../Domain/Incidencias/armar-incidencias';
import { armarLibro } from '../../Domain/Libro/armar-libro';
import { detectarPayouts } from '../../Domain/Payouts/detectar-payouts';
import type { FilaTelemetria } from '../../Domain/Trades/estado-en-vivo';
import { eventosDeUsuario } from '../../Models/Ninja/MD_TB_NinjaEventos';
import { vistasDeCuentas } from '../../Models/Ninja/MD_TB_NinjaInventarios';
import { armarCoberturas } from '../Coberturas/SV_Coberturas';
import { armarCuentasDelTitular } from '../Cuentas/SV_Cuentas';

type Vista = { cuenta: string; conexion: string; at: string; saldo: number | null };

/**
 * Todo lo que el sistema sabe de un titular, calculado desde los datos crudos de Ninja:
 * trades, coberturas, libro, movimientos de dinero, cuentas prop, payouts e incidencias.
 * Nada de esto se guarda: se recalcula siempre con las mismas reglas.
 */
export function armarEstadoDelTitular(filas: readonly (FilaTelemetria & { conector_id?: string })[], vistas: readonly Vista[], ahora = new Date()) {
  const { coberturas, propsSinBroker, abiertos, trades } = armarCoberturas(filas, ahora);
  const cuentasBroker = [...new Set(trades.filter((t) => t.rol === 'broker').map((t) => t.accountName))];
  const dinero = cuentasBroker.flatMap((cuenta) => detectarMovimientosDeDinero(cuenta, trades, filas));
  const cuentas = armarCuentasDelTitular(trades, vistas);
  const payouts = cuentas.filter((c) => c.programa.fase === 'Funded')
    .flatMap((c) => detectarPayouts(c.cuenta, c.primeraVezAt, trades, filas));
  return {
    trades, coberturas, propsSinBroker, dinero, cuentas, payouts, cuentasBroker,
    libro: armarLibro(coberturas, propsSinBroker, dinero),
    incidencias: armarIncidencias({ coberturas, propsSinBroker, dinero, cuentas, payouts, abiertos, cuentasNumericas: cuentasBroker }, ahora),
  };
}

export async function estadoDelTitular(pool: pg.Pool, usuarioId: string, desde: string, ahora = new Date()) {
  const [filas, vistas] = await Promise.all([eventosDeUsuario(pool, usuarioId, desde), vistasDeCuentas(pool, usuarioId, desde)]);
  return armarEstadoDelTitular(filas, vistas, ahora);
}
