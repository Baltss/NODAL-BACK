const DIA_ARGENTINO = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Argentina/Buenos_Aires', year: 'numeric', month: '2-digit', day: '2-digit' });

/** Día calendario AAAA-MM-DD en hora de Buenos Aires. */
export const diaDe = (instante: string | Date) => DIA_ARGENTINO.format(new Date(instante));

/** Período contable: el mes calendario en hora de Buenos Aires (decisión del titular, 15/12/2026). */
export const periodoDe = (instante: string | Date) => diaDe(instante).slice(0, 7);

/** El momento de algo de lo que solo se sabe el día: si es hoy, ahora; si ya pasó, el mediodía. null si es futuro o no existe. */
export function instanteDelDia(dia: string, ahora: Date): string | null {
  const mediodia = new Date(`${dia}T15:00:00.000Z`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dia) || Number.isNaN(mediodia.getTime()) || diaDe(mediodia) !== dia || dia > diaDe(ahora)) return null;
  return dia === diaDe(ahora) ? ahora.toISOString() : mediodia.toISOString();
}
