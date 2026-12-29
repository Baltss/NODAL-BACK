import type { Confirmado, VidaDeCuenta } from '../Cuentas/armar-cuentas-prop';
import type { Incidencia, Solucion } from '../Incidencias/armar-incidencias';
import type { DineroDecidido, MovimientoDeDinero } from '../Dinero/detectar-movimientos-de-dinero';
import type { LineaDelLibro } from '../Libro/repartir-resultado';
import type { PuntoDePartida } from '../Contabilidad/ganancia-realizada';
import { claves } from '../Incidencias/claves';
import type { PayoutDecidido, PropuestaDePayout } from '../Payouts/detectar-payouts';

/** Lo que el trader resolvió a mano. `clave` apunta a la incidencia (y al movimiento del libro). */
export type Decision = Readonly<{
  clave: string;
  solucion: Solucion;
  datos: Readonly<{
    /** conciliar: ids de los trades del broker y de las props, y cuentas prop cuyo trade Ninja no informó. */
    brokers?: readonly string[];
    props?: readonly string[];
    cuentas?: readonly string[];
    /** conciliar: reparto a mano (si falta, partes iguales). */
    reparto?: readonly LineaDelLibro[];
    /** conciliar: corrige el resultado que informó Ninja. cerrar_trade: con cuánto cerró. */
    resultadoCentavos?: number;
    /** eliminar: ids de los trades que dejan de contar. */
    trades?: readonly string[];
    /** indicar_cuenta_funded: la funded a la que pasó la evaluación. */
    funded?: string;
    /** confirmar_tipo_de_cuenta */
    tipo?: 'broker' | 'prop';
    /** cargar_precio */
    precioCentavos?: number;
    /** confirmar_payout: lo que llegó, ya descontado el porcentaje de la firma y las comisiones. */
    recibidoCentavos?: number;
    /** confirmar_movimiento: cuánto entró (o salió, en negativo) y cuánto fue de trades que Ninja no informó. */
    dineroCentavos?: number;
    tradesCentavos?: number;
    /** De dónde salió la plata o a dónde fue: una billetera o el bolsillo del trader ("personal"). Si falta, queda por asignar. */
    billetera?: string;
    /** confirmar_movimiento: lo que costó el envío entre la billetera y el broker. */
    comisionCentavos?: number;
    /** confirmar_plan (FTMO) */
    plan?: 'Growth' | 'Pro';
    /** confirmar_piso: el que muestra la firma; `at` lo pone el servidor. */
    pisoCentavos?: number;
    /** confirmar_punto_de_partida y confirmar_piso: el momento lo pone el servidor, no el cliente. confirmar_payout: cuándo llegó la plata. */
    at?: string;
    arrastreHeredadoCentavos?: number;
  }>;
  motivo: string;
}>;

/** Lo que el trader dijo de cada movimiento de dinero del broker. */
export function aplicarDecisionesAlDinero(dinero: readonly MovimientoDeDinero[], decisiones: readonly Decision[]): DineroDecidido[] {
  const decision = new Map(decisiones.filter((d) => d.solucion === 'confirmar_movimiento').map((d) => [d.clave, d.datos]));
  return dinero.map((m) => {
    const d = decision.get(claves.dinero(m));
    const registrado = d ? { dineroCentavos: d.dineroCentavos!, tradesCentavos: d.tradesCentavos! } : null;
    return { ...m, registrado, pendienteCentavos: m.efectivoCentavos - (registrado ? registrado.dineroCentavos + registrado.tradesCentavos : 0) };
  });
}

/** Una incidencia con una decisión del trader queda resuelta. */
export function resolverIncidencias(incidencias: readonly Incidencia[], decisiones: readonly Decision[]) {
  const decididas = new Map(decisiones.map((d) => [d.clave, d]));
  return incidencias.map((i) => ({ ...i, estado: decididas.has(i.clave) ? 'resuelta' as const : i.estado, decision: decididas.get(i.clave) ?? null }));
}

/** Tienen su propia revisión: los trades en Services/Operaciones, las cuentas en Services/Cuentas y el dinero en Services/Broker. */
const CON_REVISION_PROPIA: ReadonlySet<Solucion> = new Set<Solucion>(['conciliar', 'eliminar', 'cerrar_trade', 'confirmar_plan', 'confirmar_piso', 'marcar_quemada', 'confirmar_movimiento']);

/** Valida una decisión contra la incidencia vigente: solo se acepta una salida que la incidencia ofrece. */
export function validarDecision(incidencias: readonly Incidencia[], decision: Decision): string | null {
  const incidencia = incidencias.find((i) => i.clave === decision.clave);
  if (!incidencia) return 'No existe esa incidencia (puede que ya se haya resuelto).';
  if (!incidencia.soluciones.includes(decision.solucion)) return 'Esa solución no corresponde a esta incidencia.';
  if (!decision.motivo.trim()) return 'Falta el motivo.';
  if (CON_REVISION_PROPIA.has(decision.solucion)) return 'Eso se corrige desde Operaciones, Cuentas prop o Broker.';
  if (decision.solucion === 'indicar_cuenta_funded' && !decision.datos.funded) return 'Indicá la cuenta funded.';
  if (decision.solucion === 'confirmar_tipo_de_cuenta' && !decision.datos.tipo) return 'Indicá si la cuenta es broker o prop.';
  const centavos = (v: number | undefined) => Number.isSafeInteger(v) && v! >= 0;
  if (decision.solucion === 'cargar_precio' && !centavos(decision.datos.precioCentavos)) return 'El precio tiene que ser un importe en centavos, 0 o más.';
  if (decision.solucion === 'confirmar_punto_de_partida' && !centavos(decision.datos.arrastreHeredadoCentavos)) return 'El arrastre heredado tiene que ser un importe en centavos, 0 o más.';
  if (decision.solucion === 'confirmar_punto_de_partida' && !decision.datos.at) return 'Falta el momento del punto de partida.';
  return null;
}

/** La evaluación que el trader indicó que pasó a una funded queda vinculada a ella. */
export function aplicarDecisionesALasCuentas(vidas: readonly VidaDeCuenta[], decisiones: readonly Decision[]): VidaDeCuenta[] {
  const pases = new Map(decisiones.filter((d) => d.solucion === 'indicar_cuenta_funded' && d.datos.funded)
    .map((d) => [d.clave.replace(/^pase:/, ''), d.datos.funded!]));
  const origen = new Map([...pases].map(([evaluacion, funded]) => [funded, evaluacion]));
  return vidas.map((v) => pases.has(v.cuenta) ? { ...v, estado: 'paso_a_funded', pasoA: pases.get(v.cuenta)! }
    : origen.has(v.cuenta) ? { ...v, vieneDe: origen.get(v.cuenta)! } : v);
}

/** Tipo de cada cuenta de nombre numérico que el trader confirmó (broker o prop). */
export function tiposConfirmados(decisiones: readonly Decision[]): ReadonlyMap<string, 'broker' | 'prop'> {
  return new Map(decisiones.filter((d) => d.solucion === 'confirmar_tipo_de_cuenta' && d.datos.tipo)
    .map((d) => [d.clave.replace(/^numerica:/, ''), d.datos.tipo!]));
}

/** Lo que el trader confirmó de cada cuenta: su plan, su piso, que se quemó o que cobró un payout. */
export function confirmadoDeCadaCuenta(decisiones: readonly Decision[]): ReadonlyMap<string, Confirmado> {
  const por = new Map<string, Confirmado>();
  for (const { solucion, clave, datos } of decisiones) {
    const v: Confirmado | null = solucion === 'confirmar_plan' ? { plan: datos.plan } : solucion === 'confirmar_piso' ? { piso: { at: datos.at!, centavos: datos.pisoCentavos! } }
      : solucion === 'marcar_quemada' ? { quemada: true } : solucion === 'confirmar_payout' ? { primerPayoutAt: clave.slice(clave.indexOf('@') + 1) } : null;
    const cuenta = clave.slice(clave.indexOf(':') + 1).split('@')[0];
    const previo = por.get(cuenta);
    if (v) por.set(cuenta, { ...previo, ...v, ...(previo?.primerPayoutAt && v.primerPayoutAt && previo.primerPayoutAt < v.primerPayoutAt ? { primerPayoutAt: previo.primerPayoutAt } : {}) });
  }
  return por;
}

/** Payouts con la decisión del trader: "no es payout" lo saca; "confirmar" lo marca, cumpla o no la regla. */
export function aplicarDecisionesALosPayouts(payouts: readonly PropuestaDePayout[], decisiones: readonly Decision[]): PayoutDecidido[] {
  const decision = new Map(decisiones.map((d) => [d.clave, d]));
  return payouts.flatMap((p) => {
    const d = decision.get(claves.payout(p));
    return d?.solucion === 'no_es_payout' ? []
      : [{ ...p, confirmado: d?.solucion === 'confirmar_payout', recibidoCentavos: d?.datos.recibidoCentavos ?? p.montoCentavos }];
  });
}

/** El punto de partida del titular, si ya lo hizo. */
export function puntoDePartida(decisiones: readonly Decision[]): PuntoDePartida | null {
  const d = decisiones.find((x) => x.solucion === 'confirmar_punto_de_partida');
  return d ? { at: d.datos.at!, arrastreHeredadoCentavos: d.datos.arrastreHeredadoCentavos! } : null;
}

/** Precio de compra cargado por cuenta. */
export function preciosCargados(decisiones: readonly Decision[]): ReadonlyMap<string, number> {
  return new Map(decisiones.filter((d) => d.solucion === 'cargar_precio').map((d) => [d.clave.replace(/^precio:/, ''), d.datos.precioCentavos!]));
}
