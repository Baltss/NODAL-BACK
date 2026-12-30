import type pg from 'pg';
import { aplicarDecisionesALosPayouts, aplicarDecisionesAlDinero, payoutsCargados, preciosCargados, puntoDePartida, resolverIncidencias, tiposConfirmados, yaLasTenia, type Decision } from '../../Domain/Decisiones/aplicar-decisiones';
import { armarBilleteras, armarFlujos, type Billetera, type MovimientoCargado } from '../../Domain/Billeteras/armar-billeteras';
import type { Acuerdo } from '../../Domain/Administracion/acuerdo';
import { calcularGananciaRealizada } from '../../Domain/Contabilidad/ganancia-realizada';
import { detectarMovimientosDeDinero } from '../../Domain/Dinero/detectar-movimientos-de-dinero';
import { claves } from '../../Domain/Incidencias/claves';
import { armarIncidencias } from '../../Domain/Incidencias/armar-incidencias';
import { armarLibro } from '../../Domain/Libro/armar-libro';
import { detectarPayouts } from '../../Domain/Payouts/detectar-payouts';
import { ajusteDeCerrados, type MesCerrado } from '../../Domain/Periodos/cierres';
import { periodoDe } from '../../Domain/Periodos/periodo';
import { resumirPeriodo } from '../../Domain/Periodos/resumir-periodo';
import { billeterasDeUsuario, movimientosDeUsuario } from '../../Models/Billeteras/MD_TB_Billeteras';
import { acuerdosDeUsuario } from '../../Models/Administracion/MD_TB_Acuerdos';
import { mesesCerrados } from '../../Models/Cierres/MD_TB_Cierres';
import { decisionesVigentes } from '../../Models/Decisiones/MD_TB_Decisiones';
import { armarCoberturas } from '../Coberturas/SV_Coberturas';
import { armarCuentasDelTitular } from '../Cuentas/SV_Cuentas';
import { datosDeNinja, type DatosDeNinja } from './SV_DatosDeNinja';

/** Lo que no sale de Ninja ni de una decisión: las billeteras del trader, cómo se reparte su ganancia y los meses cerrados. */
export type DatosContables = Readonly<{ billeteras: readonly Billetera[]; movimientos: readonly MovimientoCargado[]; acuerdos: readonly Acuerdo[]; cierres: readonly MesCerrado[] }>;
const SIN_DATOS_CONTABLES: DatosContables = { billeteras: [], movimientos: [], acuerdos: [], cierres: [] };

/**
 * Todo lo que el sistema sabe de un titular, calculado desde los datos crudos de Ninja:
 * trades, coberturas, libro, movimientos de dinero, cuentas prop, payouts, incidencias y el resumen del período.
 * Nada de esto se guarda: se recalcula siempre con las mismas reglas.
 */
export function armarEstadoDelTitular({ cuentas: datos, vistas }: DatosDeNinja, decisiones: readonly Decision[] = [], ahora = new Date(), contable: DatosContables = SIN_DATOS_CONTABLES) {
  const confirmados = tiposConfirmados(decisiones);
  const { coberturas, propsSinBroker, abiertos, trades, eliminados } = armarCoberturas(datos, decisiones);
  const lecturasDe = (cuenta: string) => datos.get(cuenta)?.lecturas ?? [];
  const cuentasBroker = [...new Set(trades.filter((t) => t.rol === 'broker').map((t) => t.accountName))];
  // El dinero y los payouts miran todos los trades, también los eliminados: su plata se movió de verdad
  // y no tiene que aparecer como un depósito o un payout.
  const dinero = aplicarDecisionesAlDinero(cuentasBroker.flatMap((cuenta) => detectarMovimientosDeDinero(cuenta, trades, lecturasDe(cuenta))), decisiones);
  const cuentas = armarCuentasDelTitular(trades.filter((t) => !eliminados.has(t)), vistas, decisiones, ahora);
  // Cuando la firma cierra una cuenta que tocó el piso, le saca el saldo: eso no es un payout.
  const marcadas = new Set(decisiones.filter((d) => d.solucion === 'marcar_quemada').map((d) => d.clave));
  const cerradaPorLaFirma = (c: (typeof cuentas)[number], desde: string) => c.quemadaAt !== null && desde >= c.quemadaAt && !marcadas.has(claves.quema(c.cuenta));
  const payouts = [...cuentas.filter((c) => c.programa.fase === 'Funded')
    .flatMap((c) => detectarPayouts(c.cuenta, trades, lecturasDe(c.cuenta)).filter((p) => !cerradaPorLaFirma(c, p.desde))), ...payoutsCargados(decisiones)];
  const partida = puntoDePartida(decisiones);
  // Antes del punto de partida la app no contabiliza nada de lo que mandan los conectores.
  const libro = partida ? armarLibro(coberturas, propsSinBroker, dinero).filter((m) => m.fecha > partida.at) : [];
  const payoutsDecididos = aplicarDecisionesALosPayouts(payouts, decisiones);
  const realizado = partida
    ? calcularGananciaRealizada({ partida, cuentas, libro, payouts: payoutsDecididos, precios: preciosCargados(decisiones), yaLasTenia: yaLasTenia(decisiones) })
    : { eventos: [], cadenas: [], arrastrePendienteCentavos: 0 };
  const primeraVez = new Map(cuentas.map((c) => [c.cuenta, c.primeraVezAt]));
  const flujos = partida ? armarFlujos({ partidaAt: partida.at, libro, payouts: payoutsDecididos, decisiones, movimientos: contable.movimientos,
    compradas: new Map(realizado.cadenas.filter((c) => c.comprada).map((c) => [c.cuentas[0], primeraVez.get(c.cuentas[0])!])) }) : [];
  const conCadena = (cual: 'sinPrecio' | 'sinOrigen') => { const son = new Set(realizado.cadenas.filter((c) => c[cual]).map((c) => c.cuentas[0])); return cuentas.filter((c) => son.has(c.cuenta)); };
  const enVivo = (periodo: string, ajusteDeCerradosCentavos = 0) => resumirPeriodo(periodo, { libro, cuentas, yaLasTenia: yaLasTenia(decisiones), payouts: payoutsDecididos, partida, realizado, acuerdos: contable.acuerdos, ajusteDeCerradosCentavos });
  /** Un mes cerrado vale lo que se cerró, aunque el cálculo de hoy dé otra cosa. */
  const resumen = (periodo = periodoDe(ahora)) => {
    const cierre = contable.cierres.find((c) => c.periodo === periodo);
    return cierre ? { ...enVivo(periodo), ...cierre.resumen } : enVivo(periodo, ajusteDeCerrados(periodo, partida?.at ?? null, contable.cierres, (p) => enVivo(p).gananciaRealizadaCentavos));
  };
  return {
    trades, eliminados, coberturas, propsSinBroker, dinero, cuentas, payouts, cuentasBroker, libro, partida, realizado, flujos,
    billeteras: armarBilleteras(contable.billeteras, contable.movimientos, flujos),
    resumen,
    incidencias: resolverIncidencias(armarIncidencias({ coberturas, propsSinBroker, dinero, cuentas, payouts, abiertos,
      cuentasNumericas: cuentasBroker.filter((c) => !confirmados.has(c)), partidaAt: partida?.at ?? null, periodosCerrados: new Set(contable.cierres.map((c) => c.periodo)),
      cuentasSinPrecio: conCadena('sinPrecio'), cuentasSinOrigen: conCadena('sinOrigen') }, ahora), decisiones),
  };
}

/** Las decisiones se leen con `cliente`: dentro de una transacción, después de bloquear al titular. */
export async function cargarTitular(cliente: pg.Pool | pg.PoolClient, usuarioId: string, datos: DatosDeNinja, ahora = new Date()) {
  // De a una: dentro de una transacción hay una sola conexión.
  const decisiones = await decisionesVigentes(cliente, usuarioId);
  const contable = { billeteras: await billeterasDeUsuario(cliente, usuarioId), movimientos: await movimientosDeUsuario(cliente, usuarioId), acuerdos: await acuerdosDeUsuario(cliente, usuarioId), cierres: await mesesCerrados(cliente, usuarioId) };
  return { ...datos, decisiones, contable, estado: armarEstadoDelTitular(datos, decisiones, ahora, contable) };
}
export type Titular = Awaited<ReturnType<typeof cargarTitular>>;

export const titularDeHoy = async (pool: pg.Pool, usuarioId: string, ahora = new Date()) => cargarTitular(pool, usuarioId, await datosDeNinja(pool, usuarioId, ahora), ahora);
export const estadoDelTitular = async (pool: pg.Pool, usuarioId: string, ahora = new Date()) => (await titularDeHoy(pool, usuarioId, ahora)).estado;
