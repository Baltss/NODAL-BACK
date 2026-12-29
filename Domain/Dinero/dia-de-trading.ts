// Uno solo para todos: crear el formateador tarda cien veces más que usarlo.
const NUEVA_YORK = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hour12: false
});

/**
 * Día de trading: va de 17:00 a 17:00 hora de Nueva York (el corte diario del CME,
 * cuando Ninja reinicia el P&L realizado). Único lugar del sistema que lo calcula.
 */
export function diaDeTrading(instante: string | Date): string {
  const ny = NUEVA_YORK.formatToParts(new Date(instante));
  const valor = (tipo: Intl.DateTimeFormatPartTypes) => ny.find((p) => p.type === tipo)!.value;
  const fecha = new Date(`${valor('year')}-${valor('month')}-${valor('day')}T00:00:00Z`);
  if (Number(valor('hour')) % 24 >= 17) fecha.setUTCDate(fecha.getUTCDate() + 1);
  return fecha.toISOString().slice(0, 10);
}
