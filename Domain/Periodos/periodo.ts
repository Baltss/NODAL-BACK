/** Período contable: el mes calendario en hora de Buenos Aires (decisión del titular, 15/12/2026). */
export function periodoDe(instante: string | Date): string {
  const partes = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Argentina/Buenos_Aires', year: 'numeric', month: '2-digit' })
    .formatToParts(new Date(instante));
  const valor = (tipo: Intl.DateTimeFormatPartTypes) => partes.find((p) => p.type === tipo)!.value;
  return `${valor('year')}-${valor('month')}`;
}
