const DESFASE_BUENOS_AIRES = "-03:00";
const MES_PERIODO_EXTENDIDO = "2026-10-01";
const ULTIMO_DIA_PERIODO_EXTENDIDO = "2026-11-30";
const INICIO_SIGUIENTE_REPROGRAMADO = "2026-12-01";
const MES_SIGUIENTE_REPROGRAMADO = "2026-11-01";
/** Desde este mes (decisión del titular, 15/12/2026) cada período es un mes calendario. */
const PERIODOS_MENSUALES_DESDE = "2026-12-01";

function inicioDeMes(year: number, monthIndex: number): Date {
  return new Date(Date.UTC(year, monthIndex, 1));
}

function fechaIso(value: Date): string {
  return value.toISOString().slice(0, 10);
}

function sumarDiasUtc(value: Date, days: number): Date {
  const resultado = new Date(value);
  resultado.setUTCDate(resultado.getUTCDate() + days);
  return resultado;
}

export function primerLunesDelMes(year: number, monthIndex: number): string {
  const first = inicioDeMes(year, monthIndex);
  const daysUntilMonday = (8 - first.getUTCDay()) % 7;
  return fechaIso(sumarDiasUtc(first, daysUntilMonday));
}

export function viernesDeCorteDelMes(year: number, monthIndex: number): string {
  const anchor = new Date(Date.UTC(year, monthIndex, 15));
  const day = anchor.getUTCDay();
  const offset = day === 0 ? -2
    : day === 1 ? -3
      : day === 2 ? -4
        : day === 3 ? 2
          : day === 4 ? 1
            : day === 5 ? 0
              : -1;
  return fechaIso(sumarDiasUtc(anchor, offset));
}

export function lunesDeAperturaDelMes(year: number, monthIndex: number): string {
  return fechaIso(sumarDiasUtc(new Date(`${viernesDeCorteDelMes(year, monthIndex)}T00:00:00Z`), 3));
}

export function mesContableEn(instant = new Date()): string {
  const buenosAires = new Intl.DateTimeFormat("en-CA", {
    day: "2-digit",
    hour: "2-digit",
    hour12: false,
    month: "2-digit",
    timeZone: "America/Argentina/Buenos_Aires",
    year: "numeric",
  }).formatToParts(instant);
  const parts = Object.fromEntries(buenosAires.map((part) => [part.type, part.value]));
  const year = Number(parts.year);
  const monthIndex = Number(parts.month) - 1;
  const localDate = `${parts.year}-${parts.month}-${parts.day}`;
  const localHour = Number(parts.hour) % 24;
  if (localDate >= PERIODOS_MENSUALES_DESDE) return `${parts.year}-${parts.month}-01`;
  if (localDate >= "2026-11-01" && localDate < INICIO_SIGUIENTE_REPROGRAMADO) {
    return MES_PERIODO_EXTENDIDO;
  }
  const openingCutoff = viernesDeCorteDelMes(year, monthIndex);
  const isAtOrAfter = (date: string) => localDate > date || (localDate === date && localHour >= 19);
  const label = isAtOrAfter(openingCutoff)
    ? inicioDeMes(year, monthIndex)
    : inicioDeMes(year, monthIndex - 1);
  return `${fechaIso(label).slice(0, 7)}-01`;
}

export function calendarioDelPeriodo(periodMonth: string): Readonly<{
  inicioOperativo: string;
  cierreProgramadoAt: string;
}> {
  const match = /^(\d{4})-(\d{2})-01$/.exec(periodMonth);
  if (!match) throw new Error("El período debe tener formato YYYY-MM-01.");
  const year = Number(match[1]);
  const monthIndex = Number(match[2]) - 1;
  if (periodMonth >= PERIODOS_MENSUALES_DESDE) {
    return {
      inicioOperativo: periodMonth,
      cierreProgramadoAt: `${fechaIso(sumarDiasUtc(inicioDeMes(year, monthIndex + 1), -1))}T23:59:59${DESFASE_BUENOS_AIRES}`,
    };
  }
  const inicioOperativo = periodMonth === MES_SIGUIENTE_REPROGRAMADO
    ? INICIO_SIGUIENTE_REPROGRAMADO
    : lunesDeAperturaDelMes(year, monthIndex);
  const closeDate = periodMonth === MES_PERIODO_EXTENDIDO
    ? ULTIMO_DIA_PERIODO_EXTENDIDO
    : viernesDeCorteDelMes(year, monthIndex + 1);
  return {
    inicioOperativo,
    cierreProgramadoAt: periodMonth === MES_PERIODO_EXTENDIDO
      ? `${closeDate}T23:59:59${DESFASE_BUENOS_AIRES}`
      : `${closeDate}T19:00:00${DESFASE_BUENOS_AIRES}`,
  };
}

export function fechaPerteneceAlPeriodo(
  fechaHabil: string,
  inicioOperativo: string,
  cierreProgramadoAt: string,
): boolean {
  const closeDate = cierreProgramadoAt.slice(0, 10);
  return fechaHabil >= inicioOperativo && fechaHabil <= closeDate;
}

export function ajustarFechaAlPeriodo(
  fechaHabil: string,
  inicioOperativo: string,
  cierreProgramadoAt: string,
): string {
  const closeDate = cierreProgramadoAt.slice(0, 10);
  if (fechaHabil < inicioOperativo) return inicioOperativo;
  if (fechaHabil > closeDate) return closeDate;
  return fechaHabil;
}
