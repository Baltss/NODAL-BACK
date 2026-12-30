import type pg from 'pg';
import { revisarCambiosDeBilleteras } from '../../Domain/Billeteras/revisar-cambios-de-billeteras';
import { corregirPuntoDePartida, revisarPuntoDePartida, type CuentaCargada, type CuentaParaDeclarar, type DatosDePartida } from '../../Domain/Contabilidad/revisar-punto-de-partida';
import { periodoDe } from '../../Domain/Periodos/periodo';
import { cerradaDesde, type VidaDeCuenta } from '../../Domain/Cuentas/armar-cuentas-prop';
import { nombreDeEmpresa } from '../../Domain/Cuentas/clasificar-cuenta';
import { pisosPorEtapa } from '../../Domain/Cuentas/pisos-por-etapa';
import { reglaDePiso } from '../../Domain/Cuentas/reglas-de-piso';
import type { Decision } from '../../Domain/Decisiones/aplicar-decisiones';
import { claves } from '../../Domain/Incidencias/claves';
import { auditarAdministracion } from '../../Models/Administracion/MD_TB_Auditoria';
import { anularMovimientos, darDeBajaBilletera } from '../../Models/Billeteras/MD_TB_Billeteras';
import { anotarPedidoDePartida, pedidoDePartida } from '../../Models/Usuarios/MD_TB_Usuarios';
import { identidadDeCadaPC, identidadesActivas, PC_A_MANO, type Identidad } from '../../Models/Identidades/MD_TB_Identidades';
import { anularDecisiones, insertarDecision } from '../../Models/Decisiones/MD_TB_Decisiones';
import { saldosDelBroker } from '../Broker/SV_Broker';
import { guardarBilleteras } from '../Contabilidad/SV_Contabilidad';
import { armarCuentasDelTitular, identidadDeCadaCuenta } from '../Cuentas/SV_Cuentas';
import { conTitularBloqueado, rechazarErrores } from '../Decisiones/SV_Decisiones';
import { titularDeHoy, type Titular } from '../Titular/SV_Titular';

const esFtmo = (v: VidaDeCuenta) => v.programa.codigoEmpresa === 'FTMO';
const vistaAMano = (cuenta: string, { saldoCentavos, identidad }: NonNullable<CuentaCargada['aMano']>, ahora: Date) =>
  ({ cuenta, conexion: '', conector_id: PC_A_MANO + (identidad ?? ''), de: identidad ?? '', veces: 1, at: ahora.toISOString(), saldo: saldoCentavos / 100 });

/** Por qué no puede ser una cuenta que ya tenía al empezar. */
function impedimentoPara(v: VidaDeCuenta, { estado }: Titular): string | null {
  const at = estado.partida?.at;
  const cierre = cerradaDesde(v);
  if (!at ? v.estado !== 'viva' : cierre !== null && cierre <= at) return `${v.cuenta} ya estaba cerrada.`;
  const cadena = estado.realizado.cadenas.find((c) => c.cuentas.includes(v.cuenta));
  return v.vieneDe && cadena?.comprada ? `${v.cuenta} viene de ${v.vieneDe}, que compraste después de tu punto de partida.` : null;
}

/** Lo que la app sabe de una cuenta, para declararla sin preguntar de más. */
function paraDeclarar(v: VidaDeCuenta, titular: Titular): CuentaParaDeclarar {
  const declarada = titular.estado.partida?.cuentas.find((c) => c.cuenta === v.cuenta) ?? null;
  const programa = { ...v.programa, saldoInicialCentavos: v.saldoInicialCentavos };
  const seguida = !declarada && v.seguidaDesdeElInicio && v.etapa !== null ? { etapa: v.etapa, mejorCierreCentavos: v.mejorCierreCentavos } : null;
  return {
    cuenta: v.cuenta, abierta: v.estado === 'viva', puedeSerPrimera: v.saldoDelDiaCentavos === v.saldoInicialCentavos, declarada, impedimento: impedimentoPara(v, titular),
    planes: (esFtmo(v) ? ['Growth', 'Pro'] as const : [null]).map((plan) => ({ plan, pisos: pisosPorEtapa(plan ? { ...programa, producto: plan } : programa, v.saldoDelDiaCentavos, seguida) })),
    hoy: { etapa: v.etapa, pisoCentavos: reglaDePiso(programa)?.pisoSegunCierres(v.mejorCierreCentavos) ?? v.pisoCentavos },
  };
}

/** Una cuenta que Ninja no muestra, como si la hubiera mostrado con el saldo que dice el trader. null: no es de ninguna firma conocida. */
const vidaAMano = (cuenta: string, aMano: NonNullable<CuentaCargada['aMano']>, ahora: Date): VidaDeCuenta | null => armarCuentasDelTitular([], [vistaAMano(cuenta, aMano, ahora)], [], ahora)[0] ?? null;

/** Lo que muestra la pantalla de una cuenta. */
function mostrar(v: VidaDeCuenta, titular: Titular, identidad: Identidad | null, seVe: boolean) {
  const sabe = paraDeclarar(v, titular);
  return {
    cuenta: v.cuenta, identidad, empresa: nombreDeEmpresa(v.programa.codigoEmpresa), plan: v.programa.producto, fase: v.programa.fase, tamanoCentavos: v.saldoInicialCentavos, saldoCentavos: v.saldoActualCentavos,
    abierta: sabe.abierta, estado: v.estado, desde: v.primeraVezAt, cerradaAt: cerradaDesde(v), seVe, sePuedeQuitar: !esObligatoria(v, titular), puedeSerPrimera: sabe.puedeSerPrimera,
    planes: sabe.planes.map(({ plan, pisos }) => ({ plan, ...pisos })),
    /** Con qué se abre el formulario. */
    etapa: v.etapa, arrastreCentavos: sabe.declarada?.arrastreCentavos ?? null, pisoCentavos: sabe.declarada ? sabe.hoy.pisoCentavos : null, planElegido: esFtmo(v) ? v.programa.producto : null,
  };
}

/** Las que se veían al empezar no se pueden dejar afuera; las que sumó el trader, sí. */
const esObligatoria = (v: VidaDeCuenta, { estado: { partida } }: Titular) => partida === null ? v.estado === 'viva'
  : v.primeraVezAt <= partida.at && partida.cuentas.some((c) => c.cuenta === v.cuenta && !c.aMano);

/** Aparecieron después del punto de partida, pero no recién compradas: seguramente ya las tenía. */
function candidatas({ estado }: Titular) {
  const nuevas = new Set(estado.realizado.cadenas.filter((c) => c.sinOrigen || c.comprada).map((c) => c.cuentas[0]));
  return estado.cuentas.filter((v) => nuevas.has(v.cuenta) && (v.programa.fase !== 'Evaluation' || !v.seguidaDesdeElInicio));
}

/** Lo que NODAL ya ve antes de arrancar: el broker y las cuentas prop vivas. Después, lo que se declaró y lo que se puede sumar. */
export async function partidaDelTitular(pool: pg.Pool, usuarioId: string, ahora = new Date()) {
  const [titular, identidades, activas] = await Promise.all([titularDeHoy(pool, usuarioId, ahora), identidadDeCadaPC(pool, usuarioId), identidadesActivas(pool, usuarioId)]);
  const { estado, vistas } = titular;
  const { cuentas, saldoCentavos } = saldosDelBroker(titular);
  const identidadDe = identidadDeCadaCuenta(vistas, estado.trades, identidades);
  const seVe = new Set(vistas.filter((v) => !v.conector_id.startsWith(PC_A_MANO)).map((v) => v.cuenta));
  const mostrarlas = (vidas: readonly VidaDeCuenta[]) => vidas.map((v) => mostrar(v, titular, identidadDe(v.cuenta), seVe.has(v.cuenta)))
    .sort((a, b) => (a.identidad?.nombre ?? '').localeCompare(b.identidad?.nombre ?? '') || a.cuenta.localeCompare(b.cuenta));
  const declaradas = new Set(estado.partida?.cuentas.map((c) => c.cuenta));
  return {
    partidaAt: estado.partida?.at ?? null, /** Todavía no contó nada: puede pedir rehacerlo. */ sePuedeRehacer: sePuedeRehacer(titular), pidioRehacer: await pedidoDePartida(pool, usuarioId) !== null,
    sePuedeCorregir: estado.partida !== null && !hayMesesPropios(estado.partida, new Set(titular.contable.cierres.map((c) => c.periodo))),
    broker: cuentas.map((c) => ({ cuenta: c.cuenta, saldoCentavos: c.saldoCentavos })), brokerCentavos: saldoCentavos, identidades: activas,
    cuentas: mostrarlas(estado.cuentas.filter((v) => estado.partida ? declaradas.has(v.cuenta) : v.estado === 'viva')),
    candidatas: estado.partida ? mostrarlas(candidatas(titular)) : [],
  };
}

/** Una cuenta que el trader quiere sumar, con lo que falta decir de ella. */
export async function cuentaParaSumar(pool: pg.Pool, usuarioId: string, numero: string, aMano: NonNullable<CuentaCargada['aMano']>, ahora = new Date()) {
  const [titular, identidades, activas] = await Promise.all([titularDeHoy(pool, usuarioId, ahora), identidadDeCadaPC(pool, usuarioId), identidadesActivas(pool, usuarioId)]);
  const vista = titular.estado.cuentas.find((v) => v.cuenta === numero);
  const v = vista ?? vidaAMano(numero, aMano, ahora);
  const identidad = activas.find((i) => i.id === aMano.identidad) ?? null;
  rechazarErrores(!v ? [`NODAL no reconoce ${numero}. Copiala tal como figura en NinjaTrader.`] : aMano.identidad && !identidad ? ['Esa identidad ya no está. Actualizá la página.'] : [paraDeclarar(v, titular).impedimento].filter((e) => e !== null));
  return mostrar(v!, titular, vista ? identidadDeCadaCuenta(titular.vistas, titular.estado.trades, identidades)(numero) : identidad, Boolean(vista));
}

const exigir = (r: string | Decision): Decision => { if (typeof r === 'string') rechazarErrores([r]); return r as Decision; };

/** Lo que hace falta para revisar las cuentas que cargó: todo lo que se sabe de cada una y cuáles no pueden faltar. */
function paraRevisar(titular: Titular, cargadas: readonly CuentaCargada[], ahora: Date) {
  const vidas = new Map(titular.estado.cuentas.map((v) => [v.cuenta, v]));
  for (const c of cargadas) { const v = c.aMano && !vidas.has(c.cuenta) ? vidaAMano(c.cuenta, c.aMano, ahora) : null; if (v) vidas.set(c.cuenta, v); }
  return { conocidas: new Map(cargadas.flatMap((c) => { const v = vidas.get(c.cuenta); return v ? [[c.cuenta, paraDeclarar(v, titular)] as const] : []; })),
    obligatorias: titular.estado.cuentas.filter((v) => esObligatoria(v, titular)).map((v) => v.cuenta) };
}

/** Las identidades de las cuentas a mano tienen que ser suyas. */
async function revisarIdentidades(cliente: pg.PoolClient, usuarioId: string, cargadas: readonly CuentaCargada[]) {
  const propias = new Set((await identidadesActivas(cliente, usuarioId)).map((i) => i.id));
  if (cargadas.some((c) => c.aMano?.identidad && !propias.has(c.aMano.identidad))) rechazarErrores(['Esa identidad ya no está. Actualizá la página.']);
}

/** Una cuenta que ya tenía no lleva precio, y su plan es el que dijo acá. */
const loQueReemplaza = (d: Decision) => d.datos.declaradas!.flatMap((c) => [claves.precio(c.cuenta), ...(c.plan ? [claves.plan(c.cuenta)] : [])]);

/** El punto de partida y las billeteras se guardan juntos, o nada. */
export const hacerPuntoDePartida = (usuarioId: string, autorId: string, datos: DatosDePartida, ahora = new Date()) =>
  conTitularBloqueado(usuarioId, autorId, 'punto_de_partida', datos, async (cliente, titular, periodosCerrados) => {
    const { estado, contable } = titular;
    await revisarIdentidades(cliente, usuarioId, datos.cuentas);
    const decision = exigir(revisarPuntoDePartida(datos, { partida: estado.partida, broker: saldosDelBroker(titular).cuentas, vistas: estado.cuentas.map((c) => c.primeraVezAt), ...paraRevisar(titular, datos.cuentas, ahora) }, ahora));
    const { errores, guardar } = revisarCambiosDeBilleteras(datos.billeteras.map((b) => ({ tipo: 'crear' as const, ...b })),
      { billeteras: estado.billeteras, cargados: contable.movimientos, flujos: [], decisiones: [], partidaAt: decision.datos.at!, periodosCerrados }, ahora);
    rechazarErrores(errores);
    await anularDecisiones(cliente, usuarioId, loQueReemplaza(decision));
    await insertarDecision(cliente, usuarioId, autorId, decision);
    await guardarBilleteras(cliente, usuarioId, autorId, guardar);
    return decision.clave;
  }, ahora);

/** Los meses que vinieron cerrados de la app anterior no tienen nada que ver con este punto de partida. */
const hayMesesPropios = (partida: { at: string } | null, cerrados: ReadonlySet<string>) => partida !== null && [...cerrados].some((p) => p >= periodoDe(partida.at));

/** Rehacerlo cambia desde cuándo cuenta todo: solo mientras no haya nada contado. */
export const sePuedeRehacer = ({ estado }: Titular) => estado.partida !== null && !estado.libro.length && !estado.flujos.length;
const CON_ACTIVIDAD = 'Ya hay movimientos contados desde ese punto de partida: no se puede rehacer.';

export const pedirRehacerPartida = (usuarioId: string, ahora = new Date()) =>
  conTitularBloqueado(usuarioId, usuarioId, 'pedir_rehacer_partida', {}, async (cliente, titular) => {
    rechazarErrores(await pedidoDePartida(cliente, usuarioId) ? ['Ya lo pediste. Falta que NODAL lo autorice.'] : sePuedeRehacer(titular) ? [] : [CON_ACTIVIDAD]);
    await anotarPedidoDePartida(cliente, usuarioId, ahora);
    await auditarAdministracion(cliente, usuarioId, 'pidio_rehacer', usuarioId, {});
    return usuarioId;
  }, ahora);

/** Con la autorización vuelve a empezar: sin punto de partida ni las billeteras que había cargado. */
export const contestarRehacerPartida = (usuarioId: string, autorId: string, autoriza: boolean, ahora = new Date()) =>
  conTitularBloqueado(usuarioId, autorId, 'contestar_rehacer_partida', { autoriza }, async (cliente, titular) => {
    rechazarErrores(!await pedidoDePartida(cliente, usuarioId) ? ['Ese pedido ya se contestó. Actualizá la página.'] : autoriza && !sePuedeRehacer(titular) ? [CON_ACTIVIDAD] : []);
    if (autoriza) {
      await anularDecisiones(cliente, usuarioId, [claves.partida]);
      await anularMovimientos(cliente, titular.contable.movimientos.map((m) => m.id));
      for (const b of titular.contable.billeteras) if (b.activa) await darDeBajaBilletera(cliente, b.id);
    }
    await anotarPedidoDePartida(cliente, usuarioId, null);
    await auditarAdministracion(cliente, autorId, autoriza ? 'autorizo_rehacer' : 'nego_rehacer', usuarioId, {});
    return usuarioId;
  }, ahora);

export const corregirCuentas = (usuarioId: string, autorId: string, cuentas: readonly CuentaCargada[], ahora = new Date()) =>
  conTitularBloqueado(usuarioId, autorId, 'corregir_partida', cuentas, async (cliente, titular, cerrados) => {
    await revisarIdentidades(cliente, usuarioId, cuentas);
    const { partida } = titular.estado;
    const decision = exigir(corregirPuntoDePartida(cuentas, { partida, hayMesesCerrados: hayMesesPropios(partida, cerrados), ...paraRevisar(titular, cuentas, ahora) }, ahora));
    await anularDecisiones(cliente, usuarioId, [decision.clave, ...loQueReemplaza(decision)]);
    await insertarDecision(cliente, usuarioId, autorId, decision);
    return decision.clave;
  }, ahora);
