import type { VidaDeCuenta } from '../Cuentas/armar-cuentas-prop';
import type { Incidencia, Solucion } from '../Incidencias/armar-incidencias';
import type { LineaDelLibro, MovimientoDelLibro } from '../Libro/armar-libro';
import type { PuntoDePartida } from '../Contabilidad/ganancia-realizada';
import { claves } from '../Incidencias/claves';
import type { PropuestaDePayout } from '../Payouts/detectar-payouts';

/** Lo que el trader resolvió a mano. `clave` apunta a la incidencia (y al movimiento del libro). */
export type Decision = Readonly<{
  clave: string;
  solucion: Solucion;
  datos: Readonly<{
    /** asignar_cuentas_prop: cuentas prop del trade del broker. */
    cuentas?: readonly string[];
    /** elegir/asignar_trade_del_broker: clave de la cobertura del broker elegido. */
    cobertura?: string;
    /** indicar_cuenta_funded: la funded a la que pasó la evaluación. */
    funded?: string;
    /** confirmar_tipo_de_cuenta */
    tipo?: 'broker' | 'prop';
    /** cargar_precio */
    precioCentavos?: number;
    origenFondos?: 'aporte_trader' | 'saldo_generado';
    /** confirmar_punto_de_partida: el momento lo pone el servidor, no el cliente. */
    at?: string;
    arrastreHeredadoCentavos?: number;
  }>;
  motivo: string;
}>;

/** Reparto igual con el resto del redondeo en la primera cuenta (la misma regla que el libro automático). */
function repartir(totalCentavos: number, cuentas: readonly string[]): LineaDelLibro[] {
  const ordenadas = [...new Set(cuentas)].sort();
  const parte = Math.sign(totalCentavos) * Math.round(Math.abs(totalCentavos) / ordenadas.length);
  return ordenadas.map((cuenta, i) => ({ cuenta, centavos: i === 0 ? totalCentavos - parte * (ordenadas.length - 1) : parte }));
}

/**
 * Aplica las decisiones al libro calculado. No cambia saldos: solo cómo se clasifica cada
 * movimiento y entre qué cuentas prop se reparte. Se aplica en cada cálculo, así que un
 * recálculo nunca pisa lo que el trader resolvió.
 */
export function aplicarDecisionesAlLibro(libro: readonly MovimientoDelLibro[], decisiones: readonly Decision[]): MovimientoDelLibro[] {
  const porClave = new Map(decisiones.map((d) => [d.clave, d]));
  // Props sin broker que el trader asignó a un trade del broker: se suman a esa cobertura.
  const propsAsignadas = new Map<string, string[]>();
  for (const m of libro) {
    const d = porClave.get(m.clave);
    if (m.tipo === 'props_sin_broker' && d?.datos.cobertura)
      propsAsignadas.set(d.datos.cobertura, [...(propsAsignadas.get(d.datos.cobertura) ?? []), ...m.lineas.map((l) => l.cuenta)]);
  }

  return libro.flatMap((m): MovimientoDelLibro[] => {
    const d = porClave.get(m.clave);
    if (m.tipo === 'props_sin_broker' && d?.datos.cobertura) return [];
    const extra = propsAsignadas.get(m.clave) ?? [];
    if (d?.solucion === 'asignar_cuentas_prop' && d.datos.cuentas?.length)
      return [{ ...m, tipo: 'trade', lineas: repartir(m.resultadoCentavos, [...d.datos.cuentas, ...extra]) }];
    if (extra.length) return [{ ...m, tipo: 'trade', lineas: repartir(m.resultadoCentavos, [...m.lineas.map((l) => l.cuenta), ...extra]) }];
    if (d?.solucion === 'es_un_trade_no_informado' && (m.tipo === 'deposito' || m.tipo === 'retiro')) return [{ ...m, tipo: 'trade_no_informado' }];
    return [m];
  });
}

/** Una incidencia con una decisión del trader queda resuelta. */
export function resolverIncidencias(incidencias: readonly Incidencia[], decisiones: readonly Decision[]) {
  const decididas = new Map(decisiones.map((d) => [d.clave, d]));
  return incidencias.map((i) => ({ ...i, estado: decididas.has(i.clave) ? 'resuelta' as const : i.estado, decision: decididas.get(i.clave) ?? null }));
}

/** Valida una decisión contra la incidencia vigente: solo se acepta una salida que la incidencia ofrece. */
export function validarDecision(incidencias: readonly Incidencia[], decision: Decision): string | null {
  const incidencia = incidencias.find((i) => i.clave === decision.clave);
  if (!incidencia) return 'No existe esa incidencia (puede que ya se haya resuelto).';
  if (!incidencia.soluciones.includes(decision.solucion)) return 'Esa solución no corresponde a esta incidencia.';
  if (!decision.motivo.trim()) return 'Falta el motivo.';
  if (decision.solucion === 'asignar_cuentas_prop' && !decision.datos.cuentas?.length) return 'Elegí al menos una cuenta prop.';
  if ((decision.solucion === 'elegir_trade_del_broker' || decision.solucion === 'asignar_trade_del_broker') && !decision.datos.cobertura) return 'Elegí el trade del broker.';
  if (decision.solucion === 'indicar_cuenta_funded' && !decision.datos.funded) return 'Indicá la cuenta funded.';
  if (decision.solucion === 'confirmar_tipo_de_cuenta' && !decision.datos.tipo) return 'Indicá si la cuenta es broker o prop.';
  const centavos = (v: number | undefined) => Number.isSafeInteger(v) && v! >= 0;
  if (decision.solucion === 'cargar_precio' && !centavos(decision.datos.precioCentavos)) return 'El precio tiene que ser un importe en centavos, 0 o más.';
  if (decision.solucion === 'cargar_precio' && !['aporte_trader', 'saldo_generado'].includes(decision.datos.origenFondos ?? '')) return 'Indicá el origen de los fondos.';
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

/** Payouts con la decisión del trader: "no es payout" lo saca; "confirmar" lo marca, cumpla o no la regla. */
export function aplicarDecisionesALosPayouts(payouts: readonly PropuestaDePayout[], decisiones: readonly Decision[]) {
  const solucion = new Map(decisiones.map((d) => [d.clave, d.solucion]));
  return payouts.filter((p) => solucion.get(claves.payout(p)) !== 'no_es_payout')
    .map((p) => ({ ...p, confirmado: solucion.get(claves.payout(p)) === 'confirmar_payout' }));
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
