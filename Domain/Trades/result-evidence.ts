import type { NinjaTelemetryRow } from "./operation-probe";

/** Independent cumulative realized-P&L observations, not the cash subtraction
 * used to construct a session. Missing/reset observations never prove a result. */
export function inspectNinjaSessionResultEvidence(rows: readonly NinjaTelemetryRow[], openedAt: string,
  settledAt: string | null, result: number | null, flatAt: string | null = null): "verified" | "conflict" | "unavailable" | "missing_baseline" {
  if (!settledAt || result === null) return "unavailable";
  const ordered = [...rows].sort((a, b) => a.occurred_at.localeCompare(b.occurred_at) || a.id - b.id);
  const balances = ordered.filter((row) => row.event_type === "balance" &&
    typeof row.payload.realizedProfitLoss === "number" && Number.isFinite(row.payload.realizedProfitLoss));
  const before = balances.filter((row) => row.occurred_at < openedAt).at(-1);
  const after = balances.filter((row) => row.occurred_at >= openedAt && row.occurred_at <= settledAt).at(-1);
  if (!after) return "unavailable";
  const executions = ordered.filter((row) => row.event_type === "execution" &&
    row.occurred_at >= openedAt && row.occurred_at <= settledAt);
  if (executions.length < 2 || after.occurred_at < executions.at(-1)!.occurred_at) return "unavailable";
  // Another trade started inside the settlement wait (back-to-back trades, a
  // copier glitch): the cumulative counter mixes both, so it proves nothing.
  if (flatAt && executions.some((row) => row.occurred_at > flatAt)) return "unavailable";
  if (!before) return "missing_baseline";
  if (before.occurred_at.slice(0, 10) !== after.occurred_at.slice(0, 10)) return "unavailable";
  const cents = (row: NinjaTelemetryRow, field: string) => Math.round(Number(row.payload[field]) * 100);
  const realizedDelta = cents(after, "realizedProfitLoss") - cents(before, "realizedProfitLoss");
  if (realizedDelta === Math.round(result * 100)) return "verified";
  // A reading taken after the flat whose cash moved exactly like the realized
  // counter only saw more trading (fills that may reach us late), not a deposit.
  if (flatAt && after.occurred_at > flatAt
    && cents(after, "cashValue") - cents(before, "cashValue") === realizedDelta) return "unavailable";
  return "conflict";
}

export function ninjaSessionResultEvidence(rows: readonly NinjaTelemetryRow[], openedAt: string,
  settledAt: string | null, result: number | null): "verified" | "conflict" | "unavailable" {
  const evidence = inspectNinjaSessionResultEvidence(rows, openedAt, settledAt, result);
  return evidence === "missing_baseline" ? "unavailable" : evidence;
}

export const verifiesNinjaSessionResult = (rows: readonly NinjaTelemetryRow[], openedAt: string,
  settledAt: string | null, result: number | null) => ninjaSessionResultEvidence(rows, openedAt, settledAt, result) === "verified";
