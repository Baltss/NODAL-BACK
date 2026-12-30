import type pg from 'pg';
import { revisarCambiosDeBilleteras, type CambioDeBilleteras, type Guardado } from '../../Domain/Billeteras/revisar-cambios-de-billeteras';
import { plataDelPeriodo } from '../../Domain/Contabilidad/plata-del-periodo';
import { periodoDe } from '../../Domain/Periodos/periodo';
import { aperturaDelLibro } from '../../Domain/Periodos/resumir-periodo';
import { anularMovimientos, darDeBajaBilletera, insertarBilletera, insertarMovimiento, renombrarBilletera } from '../../Models/Billeteras/MD_TB_Billeteras';
import { detalleDelCierre } from '../../Models/Cierres/MD_TB_Cierres';
import { anularDecisiones, insertarDecision } from '../../Models/Decisiones/MD_TB_Decisiones';
import { identidadDeCadaPC, type Identidad } from '../../Models/Identidades/MD_TB_Identidades';
import { saldosDelBroker } from '../Broker/SV_Broker';
import { identidadDeCadaCuenta } from '../Cuentas/SV_Cuentas';
import { conTitularBloqueado, rechazarErrores } from '../Decisiones/SV_Decisiones';
import type { DetalleDelCierre } from '../Cierres/SV_Cierres';
import { titularDeHoy, type Titular } from '../Titular/SV_Titular';

/** Trades del broker que no pertenecen a ninguna cuenta prop: mueven el saldo pero no la ganancia realizada. */
const SIN_CUENTAS_PROP = new Set(['sin_cobertura', 'conflicto', 'trade_no_informado']);

/** Todo lo que muestra Contabilidad en un mes: qué se ganó, cómo se movió la plata y dónde está. */
export async function contabilidadDelTitular(pool: pg.Pool, usuarioId: string, periodo: string, ahora = new Date()) {
  const [titular, identidades, cierre] = await Promise.all([titularDeHoy(pool, usuarioId, ahora), identidadDeCadaPC(pool, usuarioId), detalleDelCierre<DetalleDelCierre>(pool, usuarioId, periodo)]);
  const hoy = armarContabilidad(titular, identidades, periodo, ahora);
  // De un mes cerrado se muestra de dónde salió la ganancia que se cerró, no la que daría hoy.
  return cierre ? { ...hoy, ganancia: { ...hoy.ganancia, eventos: cierre.eventos } } : hoy;
}

export function armarContabilidad(titular: Titular, identidades: ReadonlyMap<string, Identidad>, periodo: string, ahora: Date) {
  const cerrados = new Set(titular.contable.cierres.map((c) => c.periodo));
  const { estado, vistas } = titular;
  const { libro, realizado, flujos, billeteras } = estado;
  const r = estado.resumen(periodo);
  const broker = saldosDelBroker(titular);
  const identidadDe = identidadDeCadaCuenta(vistas, estado.trades, identidades);
  const delMes = (x: { at: string }) => periodoDe(x.at) === periodo;
  const ajuste = r.ajusteDeCerradosCentavos ? [{ at: `${periodo}-01T15:00:00.000Z`, cuenta: null, identidad: null, tipo: 'ajuste_de_cerrados' as const, centavos: r.ajusteDeCerradosCentavos }] : [];
  const fechas = [...libro.map((m) => m.fecha), ...realizado.eventos.map((e) => e.fecha), ...flujos.map((f) => f.at), ...billeteras.lineas.map((l) => l.at)];

  return {
    periodo, periodos: [...new Set([periodoDe(ahora), ...(ajuste.length ? [periodo] : []), ...fechas.map(periodoDe)])].sort().reverse(), cerrado: cerrados.has(periodo), partidaAt: estado.partida?.at ?? null, arrastreDePartidaCentavos: estado.partida?.arrastreHeredadoCentavos ?? 0,
    ganancia: {
      realizadaCentavos: r.gananciaRealizadaCentavos, comisionCentavos: r.comisionCentavos, comisionEtiqueta: r.comisionEtiqueta, traderCentavos: r.gananciaTraderCentavos,
      abiertoCentavos: r.flotanteCentavos, arrastreHeredadoCentavos: r.arrastrePendienteCentavos, cuentasSinPrecio: r.cuentasSinPrecio, payoutsPendientes: r.payoutsPendientes,
      sinCuentasPropCentavos: libro.filter((m) => SIN_CUENTAS_PROP.has(m.tipo) && periodoDe(m.fecha) === periodo).reduce((t, m) => t + m.resultadoCentavos, 0),
      eventos: [...ajuste, ...realizado.eventos.map((e) => ({ at: e.fecha, cuenta: e.cadena || null, identidad: e.cadena ? identidadDe(e.cadena) : null, tipo: e.tipo, centavos: e.centavos })).filter(delMes).reverse()],
    },
    plata: plataDelPeriodo(periodo, { billeteras, brokerQuieto: broker.fueraDelLibroCentavos,
      broker: { aperturaDelLibro: aperturaDelLibro(libro), inicial: r.saldoInicialBrokerCentavos, final: r.saldoFinalBrokerCentavos, trades: r.resultadoTradesCentavos } }),
    billeteras: billeteras.saldos.map(({ id, nombre, activa, saldoCentavos }) => ({ id, nombre, activa, saldoCentavos })),
    movimientos: billeteras.lineas.filter(delMes).reverse(),
    // Lo que falta asignar se muestra siempre, sea del mes que sea.
    porAsignar: flujos.filter((f) => f.billetera === null && !f.porRegistrar && !cerrados.has(periodoDe(f.at)))
      .map(({ clave, at, tipo, cuenta, centavos }) => ({ clave, at, tipo, cuenta, centavos })).reverse(),
  };
}

export async function guardarBilleteras(cliente: pg.PoolClient, usuarioId: string, autorId: string, guardar: readonly Guardado[]) {
  for (const g of guardar) {
    if (g.que === 'crear') await insertarMovimiento(cliente, autorId, { tipo: 'conteo', billetera: await insertarBilletera(cliente, usuarioId, g.nombre), destino: null, centavos: g.saldoCentavos, comisionCentavos: 0, at: g.at, nota: null });
    else if (g.que === 'renombrar') await renombrarBilletera(cliente, g.billetera, g.nombre);
    else if (g.que === 'dar_de_baja') await darDeBajaBilletera(cliente, g.billetera);
    else if (g.que === 'mover') await insertarMovimiento(cliente, autorId, g.movimiento);
    else if (g.que === 'anular') await anularMovimientos(cliente, g.movimientos);
    else { await anularDecisiones(cliente, usuarioId, [g.decision.clave]); await insertarDecision(cliente, usuarioId, autorId, g.decision); }
  }
}

export const cambiarBilleteras = (usuarioId: string, autorId: string, cambios: readonly CambioDeBilleteras[], ahora = new Date()) =>
  conTitularBloqueado(usuarioId, autorId, 'cambio_de_billeteras', cambios, async (cliente, { estado, decisiones, contable }, cerrados) => {
    const { errores, guardar } = revisarCambiosDeBilleteras(cambios,
      { billeteras: estado.billeteras, cargados: contable.movimientos, flujos: estado.flujos, decisiones, partidaAt: estado.partida?.at ?? null, periodosCerrados: cerrados }, ahora);
    rechazarErrores(errores);
    await guardarBilleteras(cliente, usuarioId, autorId, guardar);
    return cambios[0].tipo;
  }, ahora);
