import type pg from 'pg';
import { aplicarDecisionesALosPayouts, aplicarDecisionesAlDinero, preciosCargados, puntoDePartida, resolverIncidencias, tiposConfirmados, type Decision } from '../../Domain/Decisiones/aplicar-decisiones';
import { calcularGananciaRealizada } from '../../Domain/Contabilidad/ganancia-realizada';
import type { ObservacionDeInventario } from '../../Domain/Cuentas/armar-cuentas-prop';
import { detectarMovimientosDeDinero } from '../../Domain/Dinero/detectar-movimientos-de-dinero';
import { armarIncidencias } from '../../Domain/Incidencias/armar-incidencias';
import { armarLibro } from '../../Domain/Libro/armar-libro';
import { detectarPayouts } from '../../Domain/Payouts/detectar-payouts';
import { periodoDe } from '../../Domain/Periodos/periodo';
import { resumirPeriodo } from '../../Domain/Periodos/resumir-periodo';
import type { FilaTelemetria } from '../../Domain/Trades/estado-en-vivo';
import { eventosDeUsuario } from '../../Models/Ninja/MD_TB_NinjaEventos';
import { vistasDeCuentas } from '../../Models/Ninja/MD_TB_NinjaInventarios';
import { decisionesVigentes } from '../../Models/Decisiones/MD_TB_Decisiones';
import { armarCoberturas } from '../Coberturas/SV_Coberturas';
import { armarCuentasDelTitular } from '../Cuentas/SV_Cuentas';

// shortcut: lee toda la historia del titular en cada pedido (unos segundos por mes de datos);
// cuando moleste, guardar los trades ya cerrados y leer solo lo nuevo.
export const TODA_LA_HISTORIA = '2000-01-01T00:00:00Z';

/**
 * Todo lo que el sistema sabe de un titular, calculado desde los datos crudos de Ninja:
 * trades, coberturas, libro, movimientos de dinero, cuentas prop, payouts, incidencias y el resumen del período.
 * Nada de esto se guarda: se recalcula siempre con las mismas reglas.
 */
export function armarEstadoDelTitular(filas: readonly (FilaTelemetria & { conector_id?: string })[], vistas: readonly ObservacionDeInventario[], decisiones: readonly Decision[] = [], ahora = new Date()) {
  const confirmados = tiposConfirmados(decisiones);
  const { coberturas, propsSinBroker, abiertos, trades, eliminados } = armarCoberturas(filas, ahora, decisiones);
  const cuentasBroker = [...new Set(trades.filter((t) => t.rol === 'broker').map((t) => t.accountName))];
  // El dinero y los payouts miran todos los trades, también los eliminados: su plata se movió de verdad
  // y no tiene que aparecer como un depósito o un payout.
  const dinero = aplicarDecisionesAlDinero(cuentasBroker.flatMap((cuenta) => detectarMovimientosDeDinero(cuenta, trades, filas)), decisiones);
  const cuentas = armarCuentasDelTitular(trades.filter((t) => !eliminados.has(t)), vistas, decisiones, ahora);
  const payouts = cuentas.filter((c) => c.programa.fase === 'Funded')
    .flatMap((c) => detectarPayouts(c.cuenta, c.primeraVezAt, trades, filas));
  const partida = puntoDePartida(decisiones);
  // Antes del punto de partida la app no contabiliza nada de lo que mandan los conectores.
  const libro = partida ? armarLibro(coberturas, propsSinBroker, dinero).filter((m) => m.fecha > partida.at) : [];
  const payoutsDecididos = aplicarDecisionesALosPayouts(payouts, decisiones);
  const realizado = partida
    ? calcularGananciaRealizada({ partida, cuentas, libro, payouts: payoutsDecididos, precios: preciosCargados(decisiones) })
    : { eventos: [], cadenas: [], arrastrePendienteCentavos: 0 };
  const sinPrecio = new Set(realizado.cadenas.filter((c) => c.sinPrecio).map((c) => c.cuentas[0]));
  return {
    trades, eliminados, coberturas, propsSinBroker, dinero, cuentas, payouts, cuentasBroker, libro, partida, realizado,
    resumen: (periodo = periodoDe(ahora)) => resumirPeriodo(periodo, { libro, cuentas, payouts: payoutsDecididos, partida, realizado }),
    incidencias: resolverIncidencias(armarIncidencias({ coberturas, propsSinBroker, dinero, cuentas, payouts, abiertos,
      cuentasNumericas: cuentasBroker.filter((c) => !confirmados.has(c)), partidaAt: partida?.at ?? null,
      cuentasSinPrecio: cuentas.filter((c) => sinPrecio.has(c.cuenta)) }, ahora), decisiones),
  };
}

/** Todo lo del titular desde la base. En fila y no en paralelo: dentro de una transacción hay una sola conexión. */
export async function cargarTitular(cliente: pg.Pool | pg.PoolClient, usuarioId: string, ahora = new Date(), desde = TODA_LA_HISTORIA) {
  const decisiones = await decisionesVigentes(cliente, usuarioId);
  const filas = await eventosDeUsuario(cliente, usuarioId, desde);
  const vistas = await vistasDeCuentas(cliente, usuarioId, desde);
  return { decisiones, filas, vistas, estado: armarEstadoDelTitular(filas, vistas, decisiones, ahora) };
}
export type Titular = Awaited<ReturnType<typeof cargarTitular>>;

export const estadoDelTitular = async (pool: pg.Pool, usuarioId: string, desde: string, ahora = new Date()) => (await cargarTitular(pool, usuarioId, ahora, desde)).estado;
