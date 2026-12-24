import type pg from 'pg';
import { aplicarDecisionesALosPayouts, aplicarDecisionesALasCuentas, aplicarDecisionesAlLibro, preciosCargados, puntoDePartida, resolverIncidencias, tiposConfirmados, type Decision } from '../../Domain/Decisiones/aplicar-decisiones';
import { calcularGananciaRealizada } from '../../Domain/Contabilidad/ganancia-realizada';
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

type Vista = { cuenta: string; conexion: string; at: string; saldo: number | null };

/**
 * Todo lo que el sistema sabe de un titular, calculado desde los datos crudos de Ninja:
 * trades, coberturas, libro, movimientos de dinero, cuentas prop, payouts, incidencias y el resumen del período.
 * Nada de esto se guarda: se recalcula siempre con las mismas reglas.
 */
export function armarEstadoDelTitular(filas: readonly (FilaTelemetria & { conector_id?: string })[], vistas: readonly Vista[], decisiones: readonly Decision[] = [], ahora = new Date()) {
  const confirmados = tiposConfirmados(decisiones);
  const { coberturas, propsSinBroker, abiertos, trades, eliminados } = armarCoberturas(filas, ahora, decisiones);
  const cuentasBroker = [...new Set(trades.filter((t) => t.rol === 'broker').map((t) => t.accountName))];
  // El dinero y los payouts miran todos los trades, también los eliminados: su plata se movió de verdad
  // y no tiene que aparecer como un depósito o un payout.
  const dinero = cuentasBroker.flatMap((cuenta) => detectarMovimientosDeDinero(cuenta, trades, filas));
  const cuentas = aplicarDecisionesALasCuentas(armarCuentasDelTitular(trades.filter((t) => !eliminados.has(t)), vistas), decisiones);
  const payouts = cuentas.filter((c) => c.programa.fase === 'Funded')
    .flatMap((c) => detectarPayouts(c.cuenta, c.primeraVezAt, trades, filas));
  const partida = puntoDePartida(decisiones);
  // Antes del punto de partida la app no contabiliza nada de lo que mandan los conectores.
  const libro = partida ? aplicarDecisionesAlLibro(armarLibro(coberturas, propsSinBroker, dinero), decisiones).filter((m) => m.fecha > partida.at) : [];
  const payoutsDecididos = aplicarDecisionesALosPayouts(payouts, decisiones);
  const realizado = partida
    ? calcularGananciaRealizada({ partida, cuentas, libro, payouts: payoutsDecididos, precios: preciosCargados(decisiones) })
    : { eventos: [], cadenas: [], arrastrePendienteCentavos: 0 };
  const sinPrecio = new Set(realizado.cadenas.filter((c) => c.sinPrecio).map((c) => c.cuentas[0]));
  return {
    trades, coberturas, propsSinBroker, dinero, cuentas, payouts, cuentasBroker, libro, partida, realizado,
    resumen: (periodo = periodoDe(ahora)) => resumirPeriodo(periodo, { libro, cuentas, payouts: payoutsDecididos, partida, realizado }),
    incidencias: resolverIncidencias(armarIncidencias({ coberturas, propsSinBroker, dinero, cuentas, payouts, abiertos,
      cuentasNumericas: cuentasBroker.filter((c) => !confirmados.has(c)), partidaAt: partida?.at ?? null,
      cuentasSinPrecio: cuentas.filter((c) => sinPrecio.has(c.cuenta)) }, ahora), decisiones),
  };
}

export async function estadoDelTitular(pool: pg.Pool, usuarioId: string, desde: string, ahora = new Date()) {
  const [filas, vistas, decisiones] = await Promise.all([
    eventosDeUsuario(pool, usuarioId, desde), vistasDeCuentas(pool, usuarioId, desde), decisionesVigentes(pool, usuarioId)]);
  return armarEstadoDelTitular(filas, vistas, decisiones, ahora);
}
