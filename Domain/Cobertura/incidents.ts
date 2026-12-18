import { BLOCKING_REASONS, type BlockingReasonCode } from "./automatic-accounting-projection";

/** What the owner can do about a movement; each maps to a place in the editor. */
export type IncidentFix = "justify" | "accounts" | "broker" | "result" | "opening" | "close_trade";

export type Incident = Readonly<{ title: string; why: string; fixes: readonly IncidentFix[] }>;

/** The movement state the incidents are derived from. Nothing about them is stored. */
export type IncidentInput = Readonly<{
  allocationPending: boolean;
  blockingReason: string | null;
  gapCents: number | null;
  isUncovered: boolean;
  sessionStatus: string | null;
  syncIssueReason?: string | null;
}>;

const money = (cents: number) =>
  new Intl.NumberFormat("es-AR", { currency: "USD", style: "currency" }).format(Math.abs(cents) / 100);

/** Reads the blocking reason code back from its stored wording. */
export function blockingReasonCode(reason: string | null): BlockingReasonCode | null {
  if (!reason) return null;
  const entry = (Object.entries(BLOCKING_REASONS) as [BlockingReasonCode, string][])
    .find(([, text]) => reason.startsWith(text));
  return entry?.[0] ?? null;
}

const ACCOUNTS: Incident = {
  title: "Faltan las cuentas prop",
  why: "NODAL no pudo saber con qué cuentas prop se hizo este trade.",
  fixes: ["accounts", "broker"],
};

const BALANCE: Incident = {
  title: "El resultado no coincide con el saldo",
  why: "El saldo del broker y el resultado del trade no cierran, y NinjaTrader no informó cuánto ganó el trade.",
  fixes: ["result"],
};

const BY_REASON: Partial<Record<BlockingReasonCode, Incident>> = {
  batch_conflict: { ...ACCOUNTS, why: "Más de un grupo de cuentas prop coincide con este trade." },
  batch_unmatched: ACCOUNTS,
  no_members: ACCOUNTS,
  members_missing: { ...ACCOUNTS, why: "Alguna cuenta prop del trade no está registrada en NODAL." },
  phase_missing: { title: "Falta la fase", why: "Una cuenta del trade no tiene definida su vuelta.", fixes: ["accounts"] },
  company_mismatch: { title: "Cuentas de empresas distintas", why: "Un movimiento sólo puede tener cuentas de una empresa.", fixes: ["accounts"] },
  period_mismatch: { title: "Cuentas de períodos distintos", why: "Todas las cuentas deben ser del período del movimiento.", fixes: ["accounts"] },
  member_distribution_mismatch: { title: "El reparto no cierra", why: "La suma por cuenta no coincide con el resultado.", fixes: ["accounts"] },
  members_unsettled: {
    title: "Hay cuentas prop sin cerrar",
    why: "NinjaTrader todavía no informó el cierre de alguna cuenta prop de este trade.",
    fixes: ["close_trade", "accounts"],
  },
  technical_balance_missing: {
    title: "Faltan los saldos del trade",
    why: "NinjaTrader no informó el saldo inicial o final del broker.",
    fixes: ["close_trade", "result"],
  },
  broker_balance_mismatch: BALANCE,
  broker_result_conflict: BALANCE,
  broker_result_mismatch: BALANCE,
  initial_broker_balance_missing: {
    title: "Falta el punto de partida",
    why: "Sin el saldo inicial del broker no se puede encadenar este trade.",
    fixes: ["opening"],
  },
};

/** Every problem the movement has, each with at least one way out. */
export function movementIncidents(input: IncidentInput): Incident[] {
  const incidents: Incident[] = [];
  const code = blockingReasonCode(input.blockingReason);
  const known = code ? BY_REASON[code] : undefined;
  // A gap only matters on a movement with a problem; a clean trade is not second-guessed.
  const troubled = code !== null || Boolean(input.syncIssueReason) || input.isUncovered || input.allocationPending;
  if (input.gapCents && troubled) {
    incidents.push({
      title: "El saldo del broker no coincide",
      why: `Hay ${money(input.gapCents)} que ${input.gapCents > 0 ? "entraron al" : "salieron del"} broker y este trade no explica.`,
      fixes: ["justify", "result"],
    });
  }
  // A balance block is settled by the computed gap: shown above, or 0 once justified.
  if (known && !(known === BALANCE && input.gapCents !== null)) incidents.push(known);
  else if (input.isUncovered || input.allocationPending) incidents.push(ACCOUNTS);
  if (input.sessionStatus && input.sessionStatus !== "closed") {
    incidents.push({
      title: "El trade sigue abierto",
      why: "NinjaTrader no informó el cierre del trade del broker.",
      fixes: ["close_trade"],
    });
  }
  return incidents.filter((incident, index) => incidents.indexOf(incident) === index);
}
