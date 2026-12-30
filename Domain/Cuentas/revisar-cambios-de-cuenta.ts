import type { Decision } from '../Decisiones/aplicar-decisiones';
import { claves } from '../Incidencias/claves';
import type { PropuestaDePayout } from '../Payouts/detectar-payouts';
import { errorDeBilletera, type Billetera } from '../Billeteras/armar-billeteras';
import { diaDe, instanteDelDia, periodoDe } from '../Periodos/periodo';
import type { VidaDeCuenta } from './armar-cuentas-prop';
import { reglaDePiso } from './reglas-de-piso';

/** Lo que el trader carga o corrige desde Cuentas prop. */
export type CambioDeCuenta =
  | Readonly<{ tipo: 'precio'; cuenta: string; centavos: number; /** null: se asigna después. */ billetera: string | null }>
  /** `dia`: cuándo llegó la plata, AAAA-MM-DD. */
  | Readonly<{ tipo: 'payout'; clave: string; recibidoCentavos: number; billetera: string | null; dia: string }>
  | Readonly<{ tipo: 'no_es_payout'; clave: string }>
  /** Un payout que Ninja no mostró. */
  | Readonly<{ tipo: 'payout_manual'; cuenta: string; recibidoCentavos: number; billetera: string | null; dia: string }>
  | Readonly<{ tipo: 'paso_a_live'; cuenta: string }>
  | Readonly<{ tipo: 'plan'; cuenta: string; plan: 'Growth' | 'Pro' }>
  | Readonly<{ tipo: 'piso'; cuenta: string; centavos: number }>
  | Readonly<{ tipo: 'quemada'; cuenta: string }>
  /** Una funded que la app no sabe de dónde salió: pasó de esta evaluación. */
  | Readonly<{ tipo: 'viene_de'; cuenta: string; evaluacion: string }>
  /** Es de antes del punto de partida: su PC estaba apagada. No lleva precio. */
  | Readonly<{ tipo: 'ya_la_tenia'; cuenta: string }>
  /** Vuelve atrás una de estas decisiones. */
  | Readonly<{ tipo: 'deshacer'; clave: string }>;

const DE_CUENTAS = new Set<Decision['solucion']>(['cargar_precio', 'confirmar_payout', 'no_es_payout', 'confirmar_plan', 'confirmar_piso', 'marcar_quemada', 'ya_la_tenia', 'indicar_cuenta_funded', 'payout_manual', 'paso_a_live']);
const enPantalla = (dia: string) => dia.split('-').reverse().join('/');
const plata = (centavos: number) => `US$ ${(centavos / 100).toLocaleString('es-AR', { minimumFractionDigits: 2 })}`;

/**
 * Revisa los cambios y los convierte en decisiones. Si uno no se puede, explica por qué y no se
 * guarda ninguno. Volver a cargar algo ya cargado lo corrige: reemplaza la decisión anterior.
 */
export function revisarCambiosDeCuenta(cambios: readonly CambioDeCuenta[], datos: Readonly<{
  cuentas: readonly VidaDeCuenta[];
  /** Todas las bajadas detectadas, también las que ya se dijo que no son payouts. */
  payouts: readonly PropuestaDePayout[];
  /** Compradas después del punto de partida: las que llevan precio. */
  compradas: ReadonlySet<string>;
  /** Funded que aparecieron después sin evaluación conocida. */
  sinOrigen: ReadonlySet<string>;
  decisiones: readonly Decision[];
  billeteras: readonly Billetera[];
  partidaAt: string | null;
  periodosCerrados: ReadonlySet<string>;
}>, ahora: Date): { errores: string[]; decisiones: Decision[]; anular: string[] } {
  const errores: string[] = [];
  const decisiones: Decision[] = [];
  const anular = new Set<string>();
  const cuentas = new Map(datos.cuentas.map((c) => [c.cuenta, c]));
  const payouts = new Map(datos.payouts.map((p) => [claves.payout(p), p]));
  /** Cuándo cuenta en la ganancia lo que toca esa decisión; null si no la cambia. */
  const cuandoCuenta = (clave: string) => {
    const cuenta = cuentas.get(clave.slice(clave.indexOf(':') + 1));
    return clave.startsWith('payout:') ? payouts.get(clave)?.at ?? null
      : clave.startsWith('precio:') || clave.startsWith('heredada:') ? cuenta?.primeraVezAt ?? null
      : clave.startsWith('pase:') ? cuentas.get(datos.decisiones.find((d) => d.clave === clave)?.datos.funded ?? '')?.primeraVezAt ?? null
      : clave.startsWith('quema:') ? cuenta?.quemadaAt ?? cuenta?.ultimaVezAt ?? null
      : clave.startsWith('live:') ? cuenta?.pasoALiveAt ?? ahora.toISOString() : null;
  };

  const errorDeManual = (c: { recibidoCentavos: number; billetera: string | null }, llegoAt: string | null) => c.recibidoCentavos <= 0 ? 'El importe tiene que ser mayor a cero.'
    : !llegoAt ? 'La fecha no puede ser futura.' : !datos.partidaAt || llegoAt < datos.partidaAt ? 'Es anterior a tu punto de partida: no cuenta.'
    : datos.periodosCerrados.has(periodoDe(llegoAt)) ? `El período ${periodoDe(llegoAt)} ya está cerrado: no se modifica.` : errorDeBilletera(c.billetera ?? undefined, datos.billeteras);

  for (const c of cambios) {
    const cuenta = 'cuenta' in c ? cuentas.get(c.cuenta) : undefined;
    const payout = 'clave' in c ? payouts.get(c.clave) : undefined;
    let clave = '';
    let error: string | null = null;
    let nueva: Pick<Decision, 'solucion' | 'datos' | 'motivo'> | null = null;
    if ('cuenta' in c && !cuenta) error = `${c.cuenta} no es una de tus cuentas prop.`;
    else if (c.tipo === 'precio') {
      clave = claves.precio(c.cuenta);
      if (!datos.compradas.has(c.cuenta)) error = `${c.cuenta} no lleva precio: viene de otra cuenta o ya estaba en tu punto de partida.`;
      else if (c.centavos < 0) error = `El precio de ${c.cuenta} no puede ser negativo.`;
      else error = errorDeBilletera(c.billetera ?? undefined, datos.billeteras);
      nueva = { solucion: 'cargar_precio', datos: { precioCentavos: c.centavos, ...(c.billetera && { billetera: c.billetera }) }, motivo: 'Precio cargado en Cuentas prop' };
    } else if (c.tipo === 'payout' || c.tipo === 'no_es_payout') {
      clave = c.clave;
      const llegoAt = c.tipo === 'payout' ? instanteDelDia(c.dia, ahora) : null;
      if (!payout) error = 'Ese payout ya no existe. Actualizá la página.';
      else if (c.tipo === 'no_es_payout' && payout.manual) error = 'Ese payout lo cargaste a mano: deshacelo.';
      else if (c.tipo === 'no_es_payout') nueva = { solucion: 'no_es_payout', datos: {}, motivo: 'Descartado en Cuentas prop' };
      else if (payout.manual) error = errorDeManual(c, llegoAt);
      else if (c.recibidoCentavos <= 0 || c.recibidoCentavos > payout.montoCentavos) error = `De ${payout.cuenta} salieron ${plata(payout.montoCentavos)}: lo recibido tiene que ser mayor a cero y no puede superar eso.`;
      else if (!llegoAt || c.dia < diaDe(payout.desde)) error = `El payout de ${payout.cuenta} tiene que haber llegado entre el ${enPantalla(diaDe(payout.desde))} y hoy.`;
      else if (datos.periodosCerrados.has(periodoDe(llegoAt))) error = `El período ${periodoDe(llegoAt)} ya está cerrado: no se modifica.`;
      else error = errorDeBilletera(c.billetera ?? undefined, datos.billeteras);
      if (c.tipo === 'payout') nueva = { solucion: payout?.manual ? 'payout_manual' : 'confirmar_payout', datos: { recibidoCentavos: c.recibidoCentavos, at: llegoAt ?? undefined, ...(c.billetera && { billetera: c.billetera }) }, motivo: 'Payout registrado en Cuentas prop' };
    } else if (c.tipo === 'payout_manual') {
      const llegoAt = instanteDelDia(c.dia, ahora);
      clave = claves.payout({ cuenta: c.cuenta, desde: llegoAt ?? '' });
      if (cuenta!.programa.fase === 'Evaluation') error = `${c.cuenta} es una evaluación: no recibe payouts.`;
      else if (datos.payouts.some((p) => p.cuenta === c.cuenta && p.manual && (claves.payout(p) === clave || diaDe(p.at) === c.dia))) error = `Ya registraste un payout de ${c.cuenta} con esa fecha. Corregilo en Payouts.`;
      else error = errorDeManual(c, llegoAt);
      nueva = { solucion: 'payout_manual', datos: { recibidoCentavos: c.recibidoCentavos, at: llegoAt ?? undefined, ...(c.billetera && { billetera: c.billetera }) }, motivo: 'Payout cargado a mano' };
    } else if (c.tipo === 'paso_a_live') {
      clave = claves.live(c.cuenta);
      if (cuenta!.programa.fase === 'Evaluation') error = `${c.cuenta} es una evaluación: a Live pasan las Funded.`;
      else if (cuenta!.estado === 'paso_a_live') error = `${c.cuenta} ya figura como pasada a Live.`;
      else if (cuenta!.quemadaAt && datos.periodosCerrados.has(periodoDe(cuenta!.quemadaAt))) error = `El período ${periodoDe(cuenta!.quemadaAt)} ya está cerrado: no se modifica.`;
      nueva = { solucion: 'paso_a_live', datos: { at: ahora.toISOString() }, motivo: 'Pasó a Live' };
    } else if (c.tipo === 'plan') {
      clave = claves.plan(c.cuenta);
      if (cuenta!.programa.codigoEmpresa !== 'FTMO') error = `${c.cuenta} no es de FTMO: su plan sale del nombre.`;
      nueva = { solucion: 'confirmar_plan', datos: { plan: c.plan }, motivo: 'Plan confirmado en Cuentas prop' };
    } else if (c.tipo === 'piso') {
      clave = claves.piso(c.cuenta);
      const regla = reglaDePiso({ ...cuenta!.programa, saldoInicialCentavos: cuenta!.saldoInicialCentavos });
      const minimo = regla ? cuenta!.saldoInicialCentavos - regla.drawdownCentavos : 1;
      const maximo = Math.min(regla?.pisoMaximoCentavos ?? Infinity, cuenta!.saldoActualCentavos);
      if (cuenta!.estado !== 'viva') error = `${c.cuenta} ya está cerrada.`;
      else if (cuenta!.faltaConfirmar === 'plan') error = `Confirmá primero el plan de ${c.cuenta}.`;
      else if (c.centavos < minimo || c.centavos > maximo) error = `El piso de ${c.cuenta} tiene que estar entre ${plata(minimo)} y ${plata(maximo)}.`;
      nueva = { solucion: 'confirmar_piso', datos: { pisoCentavos: c.centavos, at: ahora.toISOString() }, motivo: 'Piso confirmado en Cuentas prop' };
    } else if (c.tipo === 'quemada') {
      clave = claves.quema(c.cuenta);
      if (!['viva', 'desaparecida'].includes(cuenta!.estado)) error = `${c.cuenta} ya está cerrada.`;
      nueva = { solucion: 'marcar_quemada', datos: {}, motivo: 'Marcada como quemada en Cuentas prop' };
    } else if (c.tipo === 'ya_la_tenia') {
      clave = claves.heredada(c.cuenta);
      if (!datos.compradas.has(c.cuenta) && !datos.sinOrigen.has(c.cuenta)) error = `${c.cuenta} ya tiene su origen: viene de otra cuenta o ya estaba en tu punto de partida.`;
      nueva = { solucion: 'ya_la_tenia', datos: {}, motivo: 'La tenía antes del punto de partida' };
    } else if (c.tipo === 'viene_de') {
      clave = claves.pase(c.evaluacion);
      const evaluacion = cuentas.get(c.evaluacion);
      if (!datos.sinOrigen.has(c.cuenta)) error = `${c.cuenta} ya tiene su origen: viene de otra cuenta o ya estaba en tu punto de partida.`;
      else if (evaluacion?.programa.fase !== 'Evaluation' || evaluacion.programa.codigoEmpresa !== cuenta!.programa.codigoEmpresa) error = `${c.evaluacion} no es una evaluación tuya de la misma firma.`;
      else if (evaluacion.pasoA) error = `${c.evaluacion} ya figura como pasada a ${evaluacion.pasoA}.`;
      else if (evaluacion.estado === 'quemada') error = `${c.evaluacion} figura como quemada.`;
      else if (evaluacion.primeraVezAt > cuenta!.primeraVezAt) error = `${c.evaluacion} apareció después que ${c.cuenta}.`;
      else if (datos.periodosCerrados.has(periodoDe(cuenta!.primeraVezAt))) error = `El período ${periodoDe(cuenta!.primeraVezAt)} ya está cerrado: no se modifica.`;
      nueva = { solucion: 'indicar_cuenta_funded', datos: { funded: c.cuenta }, motivo: 'Evaluación indicada en Cuentas prop' };
    } else {
      clave = c.clave;
      if (!datos.decisiones.some((d) => d.clave === clave && DE_CUENTAS.has(d.solucion))) error = 'Ese cambio ya se deshizo. Actualizá la página.';
    }

    const periodo = cuandoCuenta(clave);
    if (!error && periodo && datos.periodosCerrados.has(periodoDe(periodo))) error = `El período ${periodoDe(periodo)} ya está cerrado: no se modifica.`;
    if (!error && anular.has(clave)) error = 'Hay dos cambios para lo mismo.';
    if (error) { errores.push(error); continue; }
    anular.add(clave);
    // Si la tenía, el precio que se le había cargado ya está en el arrastre.
    if (c.tipo === 'ya_la_tenia') anular.add(claves.precio(c.cuenta));
    if (c.tipo === 'paso_a_live') anular.add(claves.quema(c.cuenta));
    if (nueva) decisiones.push({ clave, ...nueva });
  }
  return { errores, decisiones, anular: [...anular] };
}
