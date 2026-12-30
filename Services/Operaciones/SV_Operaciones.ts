import type pg from 'pg';
import { cierreDe, conciliar, resultadoDeNinja, type Conciliacion } from '../../Domain/Cobertura/conciliar-a-mano';
import { cerradaDesde } from '../../Domain/Cuentas/armar-cuentas-prop';
import type { TradeClasificado } from '../../Domain/Cobertura/emparejar-broker-y-props';
import { revisarCambio, UNA_HORA_MS, type Cambio } from '../../Domain/Cobertura/revisar-cambio';
import { puntoDePartida } from '../../Domain/Decisiones/aplicar-decisiones';
import { claves, idDeTrade } from '../../Domain/Incidencias/claves';
import { repartirExacto } from '../../Domain/Libro/repartir-resultado';
import { periodoDe } from '../../Domain/Periodos/periodo';
import { db, transaccion } from '../../DataBase/db';
import { ErrorApp } from '../../Middlewares/errores';
import { periodosCerrados } from '../../Models/Cierres/MD_TB_Cierres';
import { anularDecisiones, decisionesVigentes, insertarDecision } from '../../Models/Decisiones/MD_TB_Decisiones';
import { identidadDeCadaPC } from '../../Models/Identidades/MD_TB_Identidades';
import { datosDeNinja, type DatosDeNinja } from '../Titular/SV_DatosDeNinja';
import { clasificarTrades } from '../Coberturas/SV_Coberturas';
import { armarCuentasDelTitular, conCuentasAMano, identidadDeCadaCuenta } from '../Cuentas/SV_Cuentas';

const centavos = (valor: number | null) => valor === null ? null : Math.round(valor * 100);

async function cargar(cliente: pg.Pool | pg.PoolClient, usuarioId: string, { cuentas: datos, vistas: deNinja }: DatosDeNinja, ahora: Date) {
  const decisiones = await decisionesVigentes(cliente, usuarioId);
  const vistas = conCuentasAMano(deNinja, decisiones);
  const trades = clasificarTrades(datos, decisiones);
  const cuentas = (c: Conciliacion) => armarCuentasDelTitular(c.trades.filter((t) => !c.eliminados.has(t)), vistas, decisiones, ahora)
    .map((v) => ({ ...v, cerradaAt: cerradaDesde(v) }));
  return { decisiones, trades, vistas, cuentas };
}

/** Todo lo que muestra la página de Operaciones en un mes: conciliaciones, historial de trades y cuentas para elegir. */
export async function operacionesDelTitular(pool: pg.Pool, usuarioId: string, periodo: string, ahora = new Date()) {
  const [{ decisiones, trades, vistas, cuentas }, identidades, cerrados] = await Promise.all([
    datosDeNinja(pool, usuarioId, ahora).then((datos) => cargar(pool, usuarioId, datos, ahora)), identidadDeCadaPC(pool, usuarioId), periodosCerrados(pool, usuarioId)]);
  const c = conciliar(trades, decisiones);
  const partidaAt = puntoDePartida(decisiones)?.at ?? null;
  // Antes del punto de partida la app no contabiliza nada; si todavía no lo hizo, se muestra todo.
  const cuenta = (t: TradeClasificado) => partidaAt === null || cierreDe(t) > partidaAt;
  const delMes = (t: TradeClasificado) => cuenta(t) && periodoDe(cierreDe(t)) === periodo;

  const identidadDe = identidadDeCadaCuenta(vistas, trades, identidades);

  const vidas = cuentas(c);
  const fases = new Map(vidas.map((v) => [v.cuenta, v.programa.fase]));
  const enGrupo = new Set(c.enCurso.flatMap((g) => g.props));
  const coberturaDe = new Map(c.coberturas.flatMap((x) => [x.broker, ...x.copiador, ...x.props].map((t) => [t, x] as const)));
  const cerradosAMano = new Set(decisiones.filter((d) => d.solucion === 'cerrar_trade').map((d) => d.clave));
  const deNinja = new Set(trades.filter((t) => t.estado === 'closed').map(idDeTrade));
  const estadoDe = (t: TradeClasificado) => {
    if (c.eliminados.has(t)) return 'eliminado' as const;
    if (t.estado !== 'closed') return 'abierto' as const;
    if (enGrupo.has(t)) return 'espera_al_broker' as const;
    const x = coberturaDe.get(t);
    return !x ? 'props_sin_broker' as const : x.estado === 'ready' ? 'conciliado' as const : x.estado === 'conflict' ? 'en_conflicto' as const : 'sin_cobertura' as const;
  };

  return {
    periodo, periodos: [...new Set([periodoDe(ahora), ...c.trades.filter(cuenta).map((t) => periodoDe(cierreDe(t)))])].sort().reverse(),
    cerrado: cerrados.has(periodo), partidaAt,
    /** Lo que movieron en el mes todos los trades del broker, conciliados o no. */
    resultadoCentavos: c.coberturas.filter((x) => delMes(x.broker)).reduce((total, x) => total + x.resultadoBrokerEnCentavos, 0),
    /** Trades del broker que siguen abiertos, sean del mes que sean, con las props que están cubriendo. */
    enCurso: c.enCurso.map(({ broker, props }) => ({
      clave: claves.cobertura({ broker }), abiertoAt: broker.abiertoAt, cuentaBroker: broker.accountName, orden: broker.orden,
      direccion: broker.direccion, cantidad: broker.quantity, instrumento: broker.instrumentos.join(' + '),
      props: props.map((p) => ({ cuenta: p.accountName, orden: p.orden, identidad: identidadDe(p.accountName), cerro: p.estado === 'closed' })),
    })).reverse(),
    conciliaciones: c.coberturas.filter((x) => x.estado === 'ready' && delMes(x.broker)).map((x) => {
      const brokers = [x.broker, ...x.copiador];
      return {
        clave: claves.cobertura(x), decision: x.manual?.clave ?? null, motivo: x.manual?.motivo ?? null,
        abiertoAt: x.broker.abiertoAt, cerroAt: brokers.map(cierreDe).sort().at(-1)!, cuentaBroker: x.broker.accountName,
        direccion: x.broker.direccion, cantidad: x.broker.quantity, instrumento: x.broker.instrumentos.join(' + '),
        resultadoCentavos: x.resultadoBrokerEnCentavos, resultadoNinjaCentavos: resultadoDeNinja(brokers),
        saldoDespuesCentavos: centavos(brokers.at(-1)!.saldoFinal),
        repartoAMano: Boolean(x.manual) && JSON.stringify(x.reparto) !== JSON.stringify(repartirExacto(x.resultadoBrokerEnCentavos, x.reparto.map((l) => l.cuenta))),
        brokers: brokers.map(idDeTrade), props: x.props.map(idDeTrade), cuentasSinTrade: x.cuentasSinTrade,
        reparto: x.reparto.map((l) => ({ ...l, identidad: identidadDe(l.cuenta), fase: fases.get(l.cuenta) ?? null, sigueAbierta: x.props.some((p) => p.accountName === l.cuenta && p.estado !== 'closed') })),
      };
    }).reverse(),
    // Orden del historial: la hora de la primera ejecución que mandó el conector, lo último arriba.
    trades: c.trades.filter(delMes).sort((a, b) => b.abiertoAt.localeCompare(a.abiertoAt) || a.accountName.localeCompare(b.accountName)).map((t) => {
      const x = coberturaDe.get(t);
      return {
        id: idDeTrade(t), orden: t.orden, cuenta: t.accountName, rol: t.rol, identidad: identidadDe(t.accountName), abiertoAt: t.abiertoAt, cerroAt: t.estado === 'closed' ? cierreDe(t) : null,
        direccion: t.direccion, cantidad: t.quantity, instrumento: t.instrumentos.join(' + '), resultadoCentavos: centavos(t.resultado), saldoDespuesCentavos: centavos(t.saldoFinal),
        estado: estadoDe(t), conciliacion: x ? claves.cobertura(x) : null,
        /** Decisión que se puede deshacer desde esta fila: la que lo eliminó, lo cerró a mano o lo dejó separado. */
        decision: c.eliminados.get(t)?.clave ?? (!deNinja.has(idDeTrade(t)) && cerradosAMano.has(claves.abierto(t)) ? claves.abierto(t) : x?.estado === 'unmatched' ? x.manual?.clave ?? null : null),
        sePuedeCerrar: t.estado !== 'closed' && ahora.getTime() - Date.parse(t.ultimoEventoAt) >= UNA_HORA_MS,
      };
    }),
    cuentas: vidas.map((v) => ({ cuenta: v.cuenta, empresa: v.programa.codigoEmpresa, fase: v.programa.fase, estado: v.estado, desde: v.primeraVezAt, cerradaAt: v.cerradaAt, identidad: identidadDe(v.cuenta) })),
    perdidas: c.perdidas.map((d) => ({ clave: d.clave, motivo: d.motivo })),
  };
}

export type PedidoDeCambio = Readonly<{ cambio: Cambio; motivo: string; /** Códigos de los avisos que el trader ya confirmó. */ confirmados: readonly string[]; /** false: solo revisar. */ aplicar: boolean }>;

/**
 * Revisa un cambio y, si se pide aplicarlo y no quedan bloqueos ni avisos sin confirmar, lo guarda.
 * Siempre se recalcula contra lo vigente, con el titular bloqueado: dos cambios a la vez no se pisan.
 */
export async function cambiarOperaciones(usuarioId: string, autorId: string, { cambio, motivo, confirmados, aplicar }: PedidoDeCambio, ahora = new Date()) {
  const datos = await datosDeNinja(db(), usuarioId, ahora);
  return transaccion(async (cliente) => {
    if (aplicar) await cliente.query('select 1 from usuarios where id = $1 for no key update', [usuarioId]);
    const { decisiones, trades, cuentas } = await cargar(cliente, usuarioId, datos, ahora);
    const r = revisarCambio({ trades, decisiones, cambio, motivo, periodosCerrados: await periodosCerrados(cliente, usuarioId),
      cuentasCon: (c) => new Map(cuentas(c).map((v) => [v.cuenta, { estado: v.estado, desde: v.primeraVezAt, hasta: v.cerradaAt }])) }, ahora);
    const listo = !r.bloqueos.length && r.avisos.every((a) => confirmados.includes(a.codigo));
    if (aplicar && listo) {
      await anularDecisiones(cliente, usuarioId, r.anular);
      if (r.decision) await insertarDecision(cliente, usuarioId, autorId, r.decision);
      await cliente.query(`insert into auditoria (usuario_id, accion, objetivo, datos) values ($1, 'cambio_de_operaciones', $2, $3)`,
        [autorId, r.decision?.clave ?? r.anular[0], JSON.stringify({ titular: usuarioId, cambio, motivo: motivo.trim(), confirmados, anuladas: r.anular })]);
    }
    return { aplicado: aplicar && listo, bloqueos: r.bloqueos, avisos: r.avisos, efectos: r.efectos };
  });
}

/** Un mes con formato AAAA-MM; sin valor, el actual. */
export function leerPeriodo(valor: unknown, ahora = new Date()): string {
  if (valor === undefined) return periodoDe(ahora);
  if (typeof valor !== 'string' || !/^\d{4}-(0[1-9]|1[0-2])$/.test(valor)) throw new ErrorApp(422, 'PERIODO_INVALIDO', 'El período tiene que ser AAAA-MM.');
  return valor;
}
