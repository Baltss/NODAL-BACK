/** Cómo se reparte la ganancia de un trader, en centésimos de punto. Lo que falta para 100% es de NODAL. */
export type Acuerdo = Readonly<{ desde: string; traderBps: number; admins: readonly Readonly<{ admin: string; bps: number }>[] }>;

/** El que vale en un período: el último que empezó. */
export const acuerdoDe = (acuerdos: readonly Acuerdo[], periodo: string): Acuerdo | null =>
  acuerdos.filter((a) => a.desde <= periodo).sort((a, b) => a.desde.localeCompare(b.desde)).at(-1) ?? null;

/** Divide la comisión entre los admins y NODAL. Suma exacto y nadie queda a más de un centavo de lo suyo. */
export function repartirComision(gananciaCentavos: number, comisionCentavos: number, acuerdo: Acuerdo | null): { admins: { admin: string; centavos: number }[]; nodalCentavos: number } {
  const base = Math.max(gananciaCentavos, 0);
  let bps = 0;
  let repartido = 0;
  const admins = (acuerdo?.admins ?? []).map((a) => {
    bps += a.bps;
    // Se redondea lo acumulado y no cada parte: los redondeos no se suman.
    const centavos = Math.round(base * bps / 10_000) - repartido;
    repartido += centavos;
    return { admin: a.admin, centavos };
  });
  return { admins, nodalCentavos: comisionCentavos - repartido };
}
