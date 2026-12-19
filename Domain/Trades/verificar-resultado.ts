import type { FilaTelemetria } from "./estado-en-vivo";

/** Se compara contra el P&L realizado acumulado de Ninja, independiente de la resta de
 * efectivo con la que se arma el trade. Si falta o se reinició, no prueba nada. */
export function inspeccionarEvidenciaResultado(filas: readonly FilaTelemetria[], abiertoAt: string,
  asentadoAt: string | null, resultado: number | null, planoAt: string | null = null): "verified" | "conflict" | "unavailable" | "missing_baseline" {
  if (!asentadoAt || resultado === null) return "unavailable";
  const ordenadas = [...filas].sort((a, b) => a.occurred_at.localeCompare(b.occurred_at) || a.id - b.id);
  const balances = ordenadas.filter((fila) => fila.event_type === "balance" &&
    typeof fila.payload.realizedProfitLoss === "number" && Number.isFinite(fila.payload.realizedProfitLoss));
  const before = balances.filter((fila) => fila.occurred_at < abiertoAt).at(-1);
  const after = balances.filter((fila) => fila.occurred_at >= abiertoAt && fila.occurred_at <= asentadoAt).at(-1);
  if (!after) return "unavailable";
  const ejecuciones = ordenadas.filter((fila) => fila.event_type === "execution" &&
    fila.occurred_at >= abiertoAt && fila.occurred_at <= asentadoAt);
  if (ejecuciones.length < 2 || after.occurred_at < ejecuciones.at(-1)!.occurred_at) return "unavailable";
  // Otro trade empezó dentro de la espera de asentamiento (trades seguidos, el
  // copiador): el acumulado mezcla los dos y no prueba nada.
  if (planoAt && ejecuciones.some((fila) => fila.occurred_at > planoAt)) return "unavailable";
  if (!before) return "missing_baseline";
  if (before.occurred_at.slice(0, 10) !== after.occurred_at.slice(0, 10)) return "unavailable";
  const cents = (fila: FilaTelemetria, field: string) => Math.round(Number(fila.payload[field]) * 100);
  const realizedDelta = cents(after, "realizedProfitLoss") - cents(before, "realizedProfitLoss");
  if (realizedDelta === Math.round(resultado * 100)) return "verified";
  // Una lectura posterior al cierre cuyo efectivo se movió igual que el realizado solo
  // vio más operaciones (ejecuciones que pueden llegar tarde), no un depósito.
  if (planoAt && after.occurred_at > planoAt
    && cents(after, "cashValue") - cents(before, "cashValue") === realizedDelta) return "unavailable";
  return "conflict";
}

export function evidenciaResultado(filas: readonly FilaTelemetria[], abiertoAt: string,
  asentadoAt: string | null, resultado: number | null): "verified" | "conflict" | "unavailable" {
  const evidence = inspeccionarEvidenciaResultado(filas, abiertoAt, asentadoAt, resultado);
  return evidence === "missing_baseline" ? "unavailable" : evidence;
}

export const resultadoVerificado = (filas: readonly FilaTelemetria[], abiertoAt: string,
  asentadoAt: string | null, resultado: number | null) => evidenciaResultado(filas, abiertoAt, asentadoAt, resultado) === "verified";
