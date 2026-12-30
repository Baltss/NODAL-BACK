/** Lo que ganó un trader en un mes y cómo se repartió. */
export type MesDeTrader = Readonly<{ periodo: string; gananciaCentavos: number; nodalCentavos: number; adminsCentavos: readonly Readonly<{ admin: string; centavos: number }>[] }>;

/** De quién es el panel: qué parte de cada mes le toca. */
export const parteDeNodal = (m: MesDeTrader) => m.nodalCentavos;
export const parteDeAdmin = (id: string) => (m: MesDeTrader) => m.adminsCentavos.find((a) => a.admin === id)?.centavos ?? 0;

/** Facturación y ganancia de cada mes, lo último arriba. Un mes en pérdida de un trader no resta de la facturación de los demás. */
export function sumarMeses(traders: readonly (readonly MesDeTrader[])[], parte: (m: MesDeTrader) => number) {
  const meses = new Map<string, { facturacionCentavos: number; parteCentavos: number }>();
  for (const m of traders.flat()) {
    const suma = meses.get(m.periodo) ?? { facturacionCentavos: 0, parteCentavos: 0 };
    meses.set(m.periodo, { facturacionCentavos: suma.facturacionCentavos + Math.max(m.gananciaCentavos, 0), parteCentavos: suma.parteCentavos + parte(m) });
  }
  return [...meses].map(([periodo, suma]) => ({ periodo, ...suma })).sort((a, b) => b.periodo.localeCompare(a.periodo));
}
