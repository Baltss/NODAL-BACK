import type pg from 'pg';
import { fijar, impedimentoParaCerrar, impedimentoParaReabrir, siguiente } from '../../Domain/Periodos/cierres';
import { periodoDe } from '../../Domain/Periodos/periodo';
import { ErrorApp } from '../../Middlewares/errores';
import { auditarAdministracion } from '../../Models/Administracion/MD_TB_Auditoria';
import { todasLasSalas } from '../../Models/Administracion/MD_TB_Salas';
import { todosLosUsuarios } from '../../Models/Administracion/MD_TB_UsuariosDeAdministracion';
import { cierrePorId, cierresDelPeriodo, insertarCierre, reabrirCierre, type Cierre } from '../../Models/Cierres/MD_TB_Cierres';
import { identidadDeCadaPC } from '../../Models/Identidades/MD_TB_Identidades';
import { armarBroker } from '../Broker/SV_Broker';
import { armarContabilidad } from '../Contabilidad/SV_Contabilidad';
import { conTitularBloqueado } from '../Decisiones/SV_Decisiones';
import { titularDeHoy, type Titular } from '../Titular/SV_Titular';

/** Lo que muestra el informe, como estaba al cerrar. */
function armarDetalle(titular: Titular, identidades: Awaited<ReturnType<typeof identidadDeCadaPC>>, periodo: string, ahora: Date) {
  const { ganancia, plata } = armarContabilidad(titular, identidades, periodo, ahora);
  const { cuentasCompradas, cuentasQuemadas, pasesAFunded, payoutsConfirmados, payoutsConfirmadosCentavos } = titular.estado.resumen(periodo);
  return {
    eventos: ganancia.eventos, plata, cuentasCompradas, cuentasQuemadas, pasesAFunded, payoutsConfirmados, payoutsConfirmadosCentavos,
    operaciones: armarBroker(titular, periodo, ahora).movimientos.map(({ at, tipo, detalle, cuentasProp, resultadoCentavos, saldoDespuesCentavos }) => ({ at, tipo, detalle, cuentasProp, resultadoCentavos, saldoDespuesCentavos })),
  };
}
export type DetalleDelCierre = ReturnType<typeof armarDetalle>;

const cerradosDe = (t: Titular) => new Set(t.contable.cierres.map((c) => c.periodo));
/** Lo que quedó sin resolver hasta ese mes. No impide cerrar: queda anotado en el cierre. */
const sinResolver = ({ estado, contable }: Titular, periodo: string) => {
  const cerrados = new Set(contable.cierres.map((c) => c.periodo));
  const deEseMes = (at: string) => periodoDe(at) <= periodo;
  return estado.incidencias.filter((i) => i.estado === 'abierta' && i.fecha && deEseMes(i.fecha)).length
    + estado.flujos.filter((f) => f.billetera === null && !f.porRegistrar && deEseMes(f.at) && !cerrados.has(periodoDe(f.at))).length;
};
const rechazar = (error: string | null) => { if (error) throw new ErrorApp(422, 'CAMBIO_INVALIDO', error); };

/** Cierra el mes de un trader: fija lo que ganó y cómo se reparte, y desde ahí ese mes no se modifica. */
export async function cerrarMes(pool: pg.Pool, usuarioId: string, autorId: string, periodo: string, ahora = new Date()) {
  const identidades = await identidadDeCadaPC(pool, usuarioId);
  await conTitularBloqueado(usuarioId, autorId, 'cerrar_mes', { periodo }, async (cliente, titular) => {
    rechazar(impedimentoParaCerrar(periodo, titular.estado.partida?.at ?? null, cerradosDe(titular), ahora));
    await insertarCierre(cliente, usuarioId, autorId, { periodo, resumen: fijar(titular.estado.resumen(periodo)), detalle: armarDetalle(titular, identidades, periodo, ahora), pendientes: sinResolver(titular, periodo), nota: null });
    await auditarAdministracion(cliente, autorId, 'cerrar_mes', usuarioId, { despues: { periodo } });
    return periodo;
  }, ahora);
}

/** El cierre queda guardado con el motivo; al cerrar de nuevo es otra versión. */
export async function reabrirMes(usuarioId: string, autorId: string, periodo: string, motivo: string, ahora = new Date()) {
  await conTitularBloqueado(usuarioId, autorId, 'reabrir_mes', { periodo, motivo }, async (cliente, titular) => {
    rechazar(!motivo.trim() ? 'Escribí el motivo.' : impedimentoParaReabrir(periodo, titular.estado.partida?.at ?? null, cerradosDe(titular)));
    await reabrirCierre(cliente, usuarioId, autorId, periodo, motivo.trim());
    await auditarAdministracion(cliente, autorId, 'reabrir_mes', usuarioId, { despues: { periodo, motivo: motivo.trim() } });
    return periodo;
  }, ahora);
}

const version = (c: Cierre) => ({ id: c.id, version: c.version, at: c.cerrado_at.toISOString(), por: c.por, pendientes: c.pendientes, nota: c.nota, reabierto: c.reabierto_at && { at: c.reabierto_at.toISOString(), por: c.reabierto_por!, motivo: c.motivo_reapertura! } });

/** Cómo está el mes de cada trader: cerrado, listo para cerrar, o por qué no se puede. Sin mes, el último que terminó. */
export async function cierresDeNodal(pool: pg.Pool, pedido: string | null, ahora = new Date()) {
  const [usuarios, salas] = await Promise.all([todosLosUsuarios(pool), todasLasSalas(pool)]);
  const titulares = new Map<string, Titular>();
  // De a uno, como en los paneles: que los demás pedidos no esperen a que terminen todos.
  for (const u of usuarios) if (u.estado !== 'pendiente') titulares.set(u.id, await titularDeHoy(pool, u.id, ahora));
  const actual = periodoDe(ahora);
  const periodos = new Set([actual]);
  for (const { estado, contable } of titulares.values()) {
    for (const c of contable.cierres) periodos.add(c.periodo);
    if (estado.partida) for (let p = periodoDe(estado.partida.at); p <= actual; p = siguiente(p)) periodos.add(p);
  }
  const lista = [...periodos].sort().reverse();
  const periodo = pedido ?? lista.find((p) => p < actual && [...titulares.values()].some((t) => t.estado.partida && periodoDe(t.estado.partida.at) <= p)) ?? actual;
  const cierres = await cierresDelPeriodo(pool, periodo);
  return {
    periodo, periodos: lista,
    traders: usuarios.flatMap((u) => {
      const titular = titulares.get(u.id);
      const partidaAt = titular?.estado.partida?.at ?? null;
      const versiones = cierres.filter((c) => c.usuario_id === u.id).map(version);
      if (!titular || (!versiones.length && (!partidaAt || periodoDe(partidaAt) > periodo))) return [];
      const cierre = versiones.find((v) => !v.reabierto) ?? null;
      const r = titular.estado.resumen(periodo);
      return [{ id: u.id, nombre: u.nombre, sala: salas.find((s) => s.id === u.sala_id)?.nombre ?? null, gananciaCentavos: r.gananciaRealizadaCentavos, traderCentavos: r.gananciaRealizadaCentavos - r.comisionCentavos, comisionCentavos: r.comisionCentavos, nodalCentavos: r.nodalCentavos,
        pendientes: cierre ? cierre.pendientes : sinResolver(titular, periodo), cierre, anteriores: versiones.filter((v) => v.reabierto),
        impedimento: cierre ? null : impedimentoParaCerrar(periodo, partidaAt, cerradosDe(titular), ahora), sePuedeReabrir: cierre !== null && !impedimentoParaReabrir(periodo, partidaAt, cerradosDe(titular)) }];
    }),
  };
}

export async function informeDelCierre(pool: pg.Pool, id: string) {
  const c = await cierrePorId<DetalleDelCierre>(pool, id);
  if (!c) throw new ErrorApp(404, 'SIN_CIERRE', 'Ese cierre no existe.');
  const nombres = new Map((await todosLosUsuarios(pool)).map((u) => [u.id, u.nombre]));
  const { adminsCentavos, ...resumen } = c.resumen;
  return { trader: c.trader, periodo: c.periodo, ...version(c), resumen: { ...resumen, admins: adminsCentavos.map((a) => ({ nombre: nombres.get(a.admin)!, centavos: a.centavos })) }, detalle: c.detalle };
}
