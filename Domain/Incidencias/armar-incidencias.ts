import type { Cobertura, TradeClasificado } from '../Cobertura/emparejar-broker-y-props';
import type { VidaDeCuenta } from '../Cuentas/armar-cuentas-prop';
import type { DineroDecidido } from '../Dinero/detectar-movimientos-de-dinero';
import type { PropuestaDePayout } from '../Payouts/detectar-payouts';
import { periodoDe } from '../Periodos/periodo';
import { claves } from './claves';

/** Cada salida lleva a una acción del trader en la app (o se resuelve sola al vencer el plazo). */
export type Solucion =
  | 'conciliar' | 'eliminar' | 'confirmar_sin_cobertura' | 'confirmar_props_sin_broker' | 'confirmar_movimiento' | 'confirmar_payout'
  | 'no_es_payout' | 'cerrar_trade' | 'indicar_cuenta_funded' | 'confirmar_plan' | 'confirmar_piso' | 'marcar_quemada' | 'confirmar_tipo_de_cuenta'
  | 'confirmar_punto_de_partida' | 'cargar_precio' | 'payout_manual' | 'paso_a_live';

export type Incidencia = Readonly<{
  codigo: 'cobertura_ambigua' | 'sin_cobertura' | 'props_sin_broker' | 'deposito' | 'retiro' | 'payout'
    | 'trade_abierto' | 'pase_sin_funded' | 'plan_sin_confirmar' | 'piso_sin_confirmar' | 'cuenta_numerica'
    | 'sin_punto_de_partida' | 'precio_pendiente' | 'funded_sin_origen';
  /** Identifica la incidencia: la decisión del trader la referencia por esta clave. */
  clave: string;
  fecha: string;
  cuenta: string | null;
  mensaje: string;
  soluciones: readonly Solucion[];
  /** Si vence sin decisión, se resuelve sola de la forma que dice `alVencer`. */
  venceAt: string | null;
  alVencer: string | null;
  /** resuelta: por una decisión del trader; resuelta_sola: venció el plazo. */
  estado: 'abierta' | 'resuelta_sola' | 'resuelta';
}>;

const HORA = 3_600_000;
const mas = (iso: string, ms: number) => new Date(Date.parse(iso) + ms).toISOString();
const pesos = (centavos: number) => (centavos / 100).toLocaleString('es-AR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const cierre = (t: TradeClasificado) => t.planoAt ?? t.ultimoEventoAt;

export type DatosDeIncidencias = Readonly<{
  coberturas: readonly Cobertura[];
  propsSinBroker: readonly (readonly TradeClasificado[])[];
  dinero: readonly DineroDecidido[];
  cuentas: readonly VidaDeCuenta[];
  payouts: readonly PropuestaDePayout[];
  abiertos: readonly TradeClasificado[];
  /** Cuentas de nombre solo numérico que se están tomando como broker sin confirmación. */
  cuentasNumericas: readonly string[];
  /** null: todavía no hizo el punto de partida (la app no contabiliza nada hasta entonces). */
  partidaAt: string | null;
  /** Lo que mueve plata de esos meses ya no se resuelve: habría que reabrirlos. */
  periodosCerrados: ReadonlySet<string>;
  /** Cuentas compradas después del punto de partida sin precio cargado. */
  cuentasSinPrecio: readonly Pick<VidaDeCuenta, 'cuenta' | 'primeraVezAt'>[];
  /** Funded que aparecieron después sin que se sepa de qué evaluación vienen. */
  cuentasSinOrigen: readonly Pick<VidaDeCuenta, 'cuenta' | 'primeraVezAt'>[];
}>;

/** Incidencias que nacen de un hecho de Ninja: antes del punto de partida no existen. */
const DE_UN_HECHO = new Set<Incidencia['codigo']>(['cobertura_ambigua', 'sin_cobertura', 'props_sin_broker', 'deposito', 'retiro',
  'payout', 'trade_abierto', 'pase_sin_funded']);
const CAMBIA_LA_GANANCIA = new Set<Incidencia['codigo']>(['cobertura_ambigua', 'sin_cobertura', 'props_sin_broker', 'deposito', 'retiro', 'payout', 'trade_abierto', 'precio_pendiente', 'funded_sin_origen']);

/**
 * Todo lo que el sistema no puede decidir solo, cada cosa con al menos una salida.
 * Las incidencias no se guardan: se calculan desde el motor cada vez, y desaparecen
 * cuando la decisión del trader (o el plazo) las resuelve.
 */
export function armarIncidencias(datos: DatosDeIncidencias, ahora = new Date()): Incidencia[] {
  const lista: Omit<Incidencia, 'estado'>[] = [];
  const agregar = (i: Omit<Incidencia, 'estado' | 'venceAt' | 'alVencer'> & Partial<Pick<Incidencia, 'venceAt' | 'alVencer'>>) => {
    if (CAMBIA_LA_GANANCIA.has(i.codigo) && datos.periodosCerrados.has(periodoDe(i.fecha))) return;
    if (!DE_UN_HECHO.has(i.codigo) || (datos.partidaAt !== null && i.fecha > datos.partidaAt)) lista.push({ venceAt: null, alVencer: null, ...i });
  };

  if (datos.partidaAt === null)
    agregar({ codigo: 'sin_punto_de_partida', clave: claves.partida, fecha: '', cuenta: null,
      mensaje: 'Realizá tu punto de partida: hasta entonces la app no contabiliza ningún trade.', soluciones: ['confirmar_punto_de_partida'] });
  for (const c of datos.cuentasSinPrecio)
    agregar({ codigo: 'precio_pendiente', clave: claves.precio(c.cuenta), fecha: c.primeraVezAt, cuenta: c.cuenta,
      mensaje: 'Cargá el precio de compra de esta cuenta.', soluciones: ['cargar_precio'] });
  for (const c of datos.cuentasSinOrigen)
    agregar({ codigo: 'funded_sin_origen', clave: claves.origen(c.cuenta), fecha: c.primeraVezAt, cuenta: c.cuenta,
      mensaje: 'Decí de qué evaluación viene esta cuenta. Si ya la tenías al empezar, agregala en tu punto de partida.', soluciones: ['indicar_cuenta_funded', 'confirmar_punto_de_partida'] });

  for (const c of datos.coberturas) {
    const clave = claves.cobertura(c);
    if (c.estado === 'conflict')
      agregar({ codigo: 'cobertura_ambigua', clave, fecha: cierre(c.broker), cuenta: c.broker.accountName,
        mensaje: 'Las cuentas prop encajan con más de un trade del broker al mismo tiempo.', soluciones: ['conciliar'] });
    // Si el trader ya la separó a mano, no hay nada que preguntar.
    if (c.estado === 'unmatched' && !c.manual)
      agregar({ codigo: 'sin_cobertura', clave, fecha: cierre(c.broker), cuenta: c.broker.accountName,
        mensaje: `Trade del broker de ${pesos(c.resultadoBrokerEnCentavos)} sin cuentas prop.`,
        soluciones: ['conciliar', 'confirmar_sin_cobertura'], venceAt: mas(cierre(c.broker), 24 * HORA), alVencer: 'Queda como trade sin cobertura.' });
  }
  for (const grupo of datos.propsSinBroker) {
    const primero = grupo[0];
    agregar({ codigo: 'props_sin_broker', clave: claves.props(grupo), fecha: cierre(primero), cuenta: null,
      mensaje: `${grupo.length} cuenta(s) prop operaron sin un trade del broker.`,
      soluciones: ['conciliar', 'confirmar_props_sin_broker'], venceAt: mas(cierre(primero), 24 * HORA), alVencer: 'Queda como día operado sin broker (resultado 0).' });
  }
  for (const m of datos.dinero.filter((m) => m.pendienteCentavos !== 0)) {
    const deposito = m.pendienteCentavos > 0;
    agregar({ codigo: deposito ? 'deposito' : 'retiro', clave: claves.pendiente(m), fecha: m.at, cuenta: m.cuenta,
      mensaje: `${deposito ? 'Entraron' : 'Salieron'} ${pesos(Math.abs(m.pendienteCentavos))} del broker sin un trade que lo explique.`,
      soluciones: ['confirmar_movimiento'] });
  }
  for (const p of datos.payouts)
    agregar({ codigo: 'payout', clave: claves.payout(p), fecha: p.at, cuenta: p.cuenta,
      mensaje: `El saldo bajó ${pesos(p.montoCentavos)} sin un trade que lo explique.`,
      soluciones: ['confirmar_payout', 'no_es_payout'] });
  for (const t of datos.abiertos.filter((t) => ahora.getTime() - Date.parse(t.ultimoEventoAt) > HORA))
    agregar({ codigo: 'trade_abierto', clave: claves.abierto(t), fecha: t.ultimoEventoAt, cuenta: t.accountName,
      mensaje: 'El trade sigue abierto hace más de una hora sin novedades de Ninja.', soluciones: ['cerrar_trade'] });
  for (const v of datos.cuentas) {
    if (v.estado === 'desaparecida' && v.alcanzoObjetivo && v.programa.fase === 'Evaluation')
      agregar({ codigo: 'pase_sin_funded', clave: claves.pase(v.cuenta), fecha: v.ultimaVezAt, cuenta: v.cuenta,
        mensaje: 'La evaluación llegó al objetivo y desapareció, pero no apareció su cuenta funded.', soluciones: ['indicar_cuenta_funded'] });
    if (v.estado === 'viva' && v.faltaConfirmar === 'plan')
      agregar({ codigo: 'plan_sin_confirmar', clave: claves.plan(v.cuenta), fecha: v.primeraVezAt, cuenta: v.cuenta,
        mensaje: 'Confirmá si es Growth o Pro: tienen pisos distintos.', soluciones: ['confirmar_plan'] });
    if (v.estado === 'viva' && v.faltaConfirmar === 'piso')
      agregar({ codigo: 'piso_sin_confirmar', clave: claves.piso(v.cuenta), fecha: v.primeraVezAt, cuenta: v.cuenta,
        mensaje: v.pisoCentavos === null ? 'Este plan no tiene regla de piso: cargá el que muestra la firma.' : 'La cuenta ya venía operando: confirmá su piso actual.', soluciones: ['confirmar_piso'] });
  }
  for (const cuenta of datos.cuentasNumericas)
    agregar({ codigo: 'cuenta_numerica', clave: claves.numerica(cuenta), fecha: '', cuenta,
      mensaje: 'Cuenta con nombre solo numérico: se toma como broker hasta que confirmes si es broker o prop.', soluciones: ['confirmar_tipo_de_cuenta'] });

  return lista
    .map((i) => ({ ...i, estado: i.venceAt && i.venceAt <= ahora.toISOString() ? 'resuelta_sola' as const : 'abierta' as const }))
    .sort((a, b) => a.fecha.localeCompare(b.fecha));
}
