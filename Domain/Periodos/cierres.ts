import { periodoDe } from './periodo';
import type { ResumenDelPeriodo } from './resumir-periodo';

/** Lo que un cierre deja fijo: aunque después cambie el cálculo, ese mes ya se informó y se cobró así. */
const FIJOS = ['gananciaRealizadaCentavos', 'ajusteDeCerradosCentavos', 'comisionCentavos', 'comisionEtiqueta', 'gananciaTraderCentavos', 'adminsCentavos', 'nodalCentavos'] as const;
export type ResumenFijo = Pick<ResumenDelPeriodo, (typeof FIJOS)[number]>;
export const fijar = (r: ResumenDelPeriodo) => Object.fromEntries(FIJOS.map((k) => [k, r[k]])) as ResumenFijo;

export type MesCerrado = Readonly<{ periodo: string; resumen: ResumenFijo }>;

export const siguiente = (periodo: string) => { const [a, m] = periodo.split('-').map(Number); return m === 12 ? `${a + 1}-01` : `${a}-${String(m + 1).padStart(2, '0')}`; };

/** El mes que toca cerrar. Los anteriores al punto de partida vienen de la app anterior y no cuentan. */
export function mesPorCerrar(partidaAt: string, cerrados: Iterable<string>): string {
  const primero = periodoDe(partidaAt);
  const ultimo = [...cerrados].filter((p) => p >= primero).sort().at(-1);
  return ultimo ? siguiente(ultimo) : primero;
}

/**
 * Lo que cambió en los meses ya cerrados desde que se cerraron: un trade que llegó tarde, una cuenta que ya tenía.
 * Esos meses no se tocan; la diferencia va entera al primero que sigue abierto, así nada se pierde ni se cuenta dos veces.
 */
export function ajusteDeCerrados(periodo: string, partidaAt: string | null, cerrados: readonly MesCerrado[], gananciaDeHoy: (periodo: string) => number): number {
  if (!partidaAt || periodo !== mesPorCerrar(partidaAt, cerrados.map((c) => c.periodo))) return 0;
  return cerrados.filter((c) => c.periodo >= periodoDe(partidaAt)).reduce((t, c) => t + gananciaDeHoy(c.periodo) - c.resumen.gananciaRealizadaCentavos, 0);
}

/** Por qué no se puede cerrar ese mes; null si se puede. */
export function impedimentoParaCerrar(periodo: string, partidaAt: string | null, cerrados: ReadonlySet<string>, ahora: Date): string | null {
  if (!partidaAt) return 'Todavía no hizo su punto de partida.';
  if (cerrados.has(periodo)) return 'Ese mes ya está cerrado.';
  if (periodo < periodoDe(partidaAt)) return 'Es anterior a su punto de partida.';
  if (periodo >= periodoDe(ahora)) return 'El mes todavía no terminó.';
  const toca = mesPorCerrar(partidaAt, cerrados);
  return toca === periodo ? null : `Primero hay que cerrar ${toca.split('-').reverse().join('/')}.`;
}

/** Se reabre de atrás para adelante: el que sigue ya contó con este. */
export function impedimentoParaReabrir(periodo: string, partidaAt: string | null, cerrados: ReadonlySet<string>): string | null {
  if (!cerrados.has(periodo)) return 'Ese mes no está cerrado. Actualizá la página.';
  if (!partidaAt || periodo < periodoDe(partidaAt)) return 'Ese cierre viene de la app anterior: no se puede reabrir.';
  return [...cerrados].some((p) => p > periodo) ? 'Primero hay que reabrir los meses que siguen.' : null;
}
