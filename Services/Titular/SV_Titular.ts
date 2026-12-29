import type pg from 'pg';
import { aplicarDecisionesALosPayouts, aplicarDecisionesAlDinero, preciosCargados, puntoDePartida, resolverIncidencias, tiposConfirmados, type Decision } from '../../Domain/Decisiones/aplicar-decisiones';
import { calcularGananciaRealizada } from '../../Domain/Contabilidad/ganancia-realizada';
import { detectarMovimientosDeDinero } from '../../Domain/Dinero/detectar-movimientos-de-dinero';
import { armarIncidencias } from '../../Domain/Incidencias/armar-incidencias';
import { armarLibro } from '../../Domain/Libro/armar-libro';
import { detectarPayouts } from '../../Domain/Payouts/detectar-payouts';
import { periodoDe } from '../../Domain/Periodos/periodo';
import { resumirPeriodo } from '../../Domain/Periodos/resumir-periodo';
import { decisionesVigentes } from '../../Models/Decisiones/MD_TB_Decisiones';
import { armarCoberturas } from '../Coberturas/SV_Coberturas';
import { armarCuentasDelTitular } from '../Cuentas/SV_Cuentas';
import { datosDeNinja, type DatosDeNinja } from './SV_DatosDeNinja';

/**
 * Todo lo que el sistema sabe de un titular, calculado desde los datos crudos de Ninja:
 * trades, coberturas, libro, movimientos de dinero, cuentas prop, payouts, incidencias y el resumen del período.
 * Nada de esto se guarda: se recalcula siempre con las mismas reglas.
 */
export function armarEstadoDelTitular({ cuentas: datos, vistas }: DatosDeNinja, decisiones: readonly Decision[] = [], ahora = new Date()) {
  const confirmados = tiposConfirmados(decisiones);
  const { coberturas, propsSinBroker, abiertos, trades, eliminados } = armarCoberturas(datos, decisiones);
  const lecturasDe = (cuenta: string) => datos.get(cuenta)?.lecturas ?? [];
  const cuentasBroker = [...new Set(trades.filter((t) => t.rol === 'broker').map((t) => t.accountName))];
  // El dinero y los payouts miran todos los trades, también los eliminados: su plata se movió de verdad
  // y no tiene que aparecer como un depósito o un payout.
  const dinero = aplicarDecisionesAlDinero(cuentasBroker.flatMap((cuenta) => detectarMovimientosDeDinero(cuenta, trades, lecturasDe(cuenta))), decisiones);
  const cuentas = armarCuentasDelTitular(trades.filter((t) => !eliminados.has(t)), vistas, decisiones, ahora);
  const payouts = cuentas.filter((c) => c.programa.fase === 'Funded')
    .flatMap((c) => detectarPayouts(c.cuenta, c.primeraVezAt, trades, lecturasDe(c.cuenta)));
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

/** Las decisiones se leen con `cliente`: dentro de una transacción, después de bloquear al titular. */
export async function cargarTitular(cliente: pg.Pool | pg.PoolClient, usuarioId: string, datos: DatosDeNinja, ahora = new Date()) {
  const decisiones = await decisionesVigentes(cliente, usuarioId);
  return { ...datos, decisiones, estado: armarEstadoDelTitular(datos, decisiones, ahora) };
}
export type Titular = Awaited<ReturnType<typeof cargarTitular>>;

export const titularDeHoy = async (pool: pg.Pool, usuarioId: string, ahora = new Date()) => cargarTitular(pool, usuarioId, await datosDeNinja(pool, usuarioId, ahora), ahora);
export const estadoDelTitular = async (pool: pg.Pool, usuarioId: string, ahora = new Date()) => (await titularDeHoy(pool, usuarioId, ahora)).estado;
