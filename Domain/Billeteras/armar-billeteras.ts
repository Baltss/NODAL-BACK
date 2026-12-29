import type { Decision } from '../Decisiones/aplicar-decisiones';
import { claves } from '../Incidencias/claves';
import type { MovimientoDelLibro } from '../Libro/armar-libro';
import type { PayoutDecidido } from '../Payouts/detectar-payouts';

export type Billetera = Readonly<{ id: string; nombre: string; activa: boolean }>;
/** La plata salió del bolsillo del trader, o fue a parar ahí. */
export const PERSONAL = 'personal';

/** Lo que el trader carga a mano. */
export type MovimientoCargado = Readonly<{
  id: string;
  /** conteo: cuánto tenía la billetera en ese momento. aporte y retiro: contra el bolsillo del trader. */
  tipo: 'conteo' | 'aporte' | 'retiro' | 'traspaso';
  billetera: string;
  destino: string | null;
  centavos: number;
  comisionCentavos: number;
  at: string;
  nota: string | null;
}>;

/** Plata que se movió entre el broker, las firmas, las billeteras y el bolsillo del trader. */
export type Flujo = Readonly<{
  clave: string;
  at: string;
  tipo: 'compra' | 'payout' | 'deposito' | 'retiro_del_broker' | 'aporte' | 'retiro' | 'traspaso';
  /** Cuenta prop o broker del otro lado. */
  cuenta: string | null;
  nota: string | null;
  /** Billetera, PERSONAL, o null si falta decirlo. */
  billetera: string | null;
  destino: string | null;
  /** Lo que se pagó, lo que llegó o lo que movió el broker; en un traspaso, lo que salió. */
  centavos: number;
  comisionCentavos: number;
  /** El broker lo mostró y el trader todavía no dijo qué fue. */
  porRegistrar: boolean;
}>;

export type Concepto = 'payouts' | 'compras' | 'aportes' | 'retiros' | 'comisiones' | 'ajustes' | 'sinAsignar';

/** Los flujos de un titular desde su punto de partida: los que salen de sus decisiones y los que cargó a mano. */
export function armarFlujos(datos: Readonly<{
  partidaAt: string;
  libro: readonly MovimientoDelLibro[];
  payouts: readonly PayoutDecidido[];
  /** Cuentas compradas después del punto de partida, con su fecha. */
  compradas: ReadonlyMap<string, string>;
  decisiones: readonly Decision[];
  movimientos: readonly MovimientoCargado[];
}>): Flujo[] {
  const decision = new Map(datos.decisiones.map((d) => [d.clave, d.datos]));
  const nuevo = (f: Pick<Flujo, 'clave' | 'at' | 'tipo' | 'cuenta' | 'centavos'> & Partial<Flujo>): Flujo =>
    ({ nota: null, destino: null, porRegistrar: false, ...f, billetera: f.billetera ?? null, comisionCentavos: f.comisionCentavos ?? 0 });
  return [
    ...[...datos.compradas].flatMap(([cuenta, at]) => {
      const d = decision.get(claves.precio(cuenta));
      return d?.precioCentavos ? [nuevo({ clave: claves.precio(cuenta), at, tipo: 'compra', cuenta, centavos: d.precioCentavos, billetera: d.billetera })] : [];
    }),
    ...datos.payouts.filter((p) => p.confirmado && p.at > datos.partidaAt).map((p) => {
      const d = decision.get(claves.payout(p))!;
      return nuevo({ clave: claves.payout(p), at: d.at ?? p.at, tipo: 'payout', cuenta: p.cuenta, centavos: p.recibidoCentavos, billetera: d.billetera });
    }),
    ...datos.libro.filter((m) => m.tipo === 'deposito' || m.tipo === 'retiro').map((m) => {
      const d = decision.get(m.clave);
      return nuevo({ clave: m.clave, at: m.fecha, tipo: m.tipo === 'deposito' ? 'deposito' : 'retiro_del_broker', cuenta: m.cuentaBroker, centavos: Math.abs(m.resultadoCentavos),
        billetera: d?.billetera, comisionCentavos: d?.comisionCentavos, porRegistrar: !d });
    }),
    ...datos.movimientos.flatMap((m) => m.tipo === 'conteo' ? [] : [nuevo({ ...m, tipo: m.tipo, clave: m.id, cuenta: null })]),
  ].sort((a, b) => a.at.localeCompare(b.at));
}

/** Qué le hace un flujo a cada billetera y a la plata total del trader, además de lo que ya movió en el broker. */
function efectosDe(f: Flujo): { billeteras: [id: string, centavos: number][]; total: Partial<Record<Concepto, number>> } {
  const { billetera: b, centavos: c, comisionCentavos: k } = f;
  if (f.tipo === 'aporte') return { billeteras: [[b!, c]], total: { aportes: c } };
  if (f.tipo === 'retiro') return { billeteras: [[b!, -c]], total: { retiros: -c } };
  if (f.tipo === 'traspaso') return { billeteras: [[b!, -c], [f.destino!, c - k]], total: { comisiones: -k } };
  if (f.tipo === 'compra') return b === null ? { billeteras: [], total: {} } : b === PERSONAL ? { billeteras: [], total: { aportes: c, compras: -c } } : { billeteras: [[b, -c]], total: { compras: -c } };
  if (f.tipo === 'payout') return b === null ? { billeteras: [], total: {} } : b === PERSONAL ? { billeteras: [], total: { payouts: c, retiros: -c } } : { billeteras: [[b, c]], total: { payouts: c } };
  if (f.tipo === 'deposito') return b === null ? { billeteras: [], total: { sinAsignar: c } } : b === PERSONAL ? { billeteras: [], total: { aportes: c } } : { billeteras: [[b, -c - k]], total: { comisiones: -k } };
  return b === null ? { billeteras: [], total: { sinAsignar: -c } } : b === PERSONAL ? { billeteras: [], total: { retiros: -c } } : { billeteras: [[b, c - k]], total: { comisiones: -k } };
}

export type LineaDeBilletera = Readonly<{
  clave: string;
  at: string;
  billetera: string;
  tipo: Flujo['tipo'] | 'ajuste';
  cuenta: string | null;
  nota: string | null;
  /** Del otro lado de un traspaso. */
  otra: string | null;
  centavos: number;
  saldoDespuesCentavos: number;
  /** Movimiento cargado a mano que se puede anular. */
  movimiento: string | null;
}>;

/**
 * El saldo de cada billetera, movimiento por movimiento. El primer conteo fija con cuánto arrancó: lo que pasó
 * antes ya está adentro de ese número, así que asignarle un payout viejo no cambia lo que tiene hoy.
 * En los conteos siguientes, lo que no explica ningún movimiento es un ajuste.
 */
export function armarBilleteras(billeteras: readonly Billetera[], cargados: readonly MovimientoCargado[], flujos: readonly Flujo[]) {
  const totales: { at: string; concepto: Concepto; centavos: number }[] = flujos.flatMap((f) =>
    Object.entries(efectosDe(f).total).filter(([, centavos]) => centavos).map(([concepto, centavos]) => ({ at: f.at, concepto: concepto as Concepto, centavos })));
  const lineas: LineaDeBilletera[] = [];
  const saldos = billeteras.map((b) => {
    const conteos = cargados.filter((m) => m.tipo === 'conteo' && m.billetera === b.id).sort((x, y) => x.at.localeCompare(y.at));
    const propios = flujos.flatMap((f) => efectosDe(f).billeteras.filter(([id]) => id === b.id).map(([, centavos]) => ({ at: f.at, f, centavos })));
    const primero = conteos[0];
    const inicial = primero ? primero.centavos - propios.filter((p) => p.at <= primero.at).reduce((t, p) => t + p.centavos, 0) : 0;
    let saldo = inicial;
    // En un mismo instante, el conteo va después: ya incluye ese movimiento.
    for (const p of [...propios.map((x) => ({ ...x, conteo: null })), ...conteos.map((conteo) => ({ at: conteo.at, f: null, centavos: 0, conteo }))]
      .sort((x, y) => x.at.localeCompare(y.at) || Number(Boolean(x.conteo)) - Number(Boolean(y.conteo)))) {
      const { f, conteo } = p;
      const centavos = conteo ? conteo.centavos - saldo : p.centavos;
      saldo += centavos;
      if (f) lineas.push({ clave: `${f.clave}:${b.id}`, at: p.at, billetera: b.id, tipo: f.tipo, cuenta: f.cuenta, nota: f.nota, otra: f.tipo !== 'traspaso' ? null : f.billetera === b.id ? f.destino : f.billetera,
        centavos, saldoDespuesCentavos: saldo, movimiento: f.cuenta === null ? f.clave : null });
      else if (conteo !== primero) {
        lineas.push({ clave: conteo!.id, at: p.at, billetera: b.id, tipo: 'ajuste', cuenta: null, nota: conteo!.nota, otra: null, centavos, saldoDespuesCentavos: saldo, movimiento: conteo!.id });
        if (centavos) totales.push({ at: p.at, concepto: 'ajustes', centavos });
      }
    }
    return { ...b, inicialCentavos: inicial, saldoCentavos: saldo };
  });
  return { saldos, lineas: lineas.sort((a, b) => a.at.localeCompare(b.at)), totales };
}
export type EstadoDeBilleteras = ReturnType<typeof armarBilleteras>;

/** Una billetera que se puede elegir: una propia y activa, o el bolsillo. */
export const errorDeBilletera = (billetera: string | undefined, billeteras: readonly Billetera[]) =>
  billetera === undefined || billetera === PERSONAL || billeteras.some((b) => b.id === billetera && b.activa) ? null : 'Esa billetera ya no existe. Actualizá la página.';
