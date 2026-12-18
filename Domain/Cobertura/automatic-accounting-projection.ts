export type AutomaticAccountingMember = Readonly<{
  accountId: string;
  allocatedBrokerResultInCents: number;
  companyId: string;
  periodId: string;
  phase: "Evaluacion" | "Primera vuelta" | "Segunda vuelta" | "Tercera vuelta" | "Cuarta vuelta" | "Quinta vuelta" | null;
}>;

export type AutomaticAccountingProjection = Readonly<{
  accountCount: number;
  companyId: string | null;
  phase: Exclude<AutomaticAccountingMember["phase"], null> | null;
  periodId: string | null;
  reason: string | null;
  reasonCode: BlockingReasonCode | null;
  status: "blocked" | "shadow_ready";
}>;

type Input = Readonly<{
  batchStatus: "conflict" | "ready" | "unmatched";
  brokerBalanceScope?: "aggregate" | "single";
  brokerClosingBalanceInCents: number | null;
  brokerOpeningBalanceInCents: number | null;
  brokerResultInCents: number;
  brokerResultVerified?: boolean;
  brokerResultConflict?: boolean;
  expectedOpeningBalanceInCents: number | null;
  members: readonly AutomaticAccountingMember[];
  technicalMemberCount: number;
  unsettledMemberCount?: number;
}>;

/** The only wording of each blocking reason; incidents read the code back from it. */
export const BLOCKING_REASONS = {
  batch_conflict: "Cobertura ambigua",
  batch_unmatched: "Cobertura sin cuentas prop compatibles",
  broker_balance_mismatch: "El saldo inicial no coincide con el último saldo contable",
  broker_result_conflict: "El resultado realizado informado no coincide con el cambio de saldo. Revisá movimientos y comisiones.",
  broker_result_mismatch: "El resultado broker no coincide con sus saldos",
  company_mismatch: "Las cuentas pertenecen a empresas distintas",
  initial_broker_balance_missing: "Falta registrar el depósito inicial del broker",
  member_distribution_mismatch: "La distribución excede la diferencia de redondeo esperada",
  members_missing: "No se pudo vincular",
  members_unsettled: "Falta confirmar el cierre de",
  no_members: "El lote no contiene cuentas prop",
  period_mismatch: "Las cuentas pertenecen a períodos distintos",
  phase_missing: "Falta definir la vuelta contable de una cuenta",
  technical_balance_missing: "Falta el saldo inicial o final de la cobertura",
} as const;

export type BlockingReasonCode = keyof typeof BLOCKING_REASONS;

export function projectAutomaticAccounting(input: Input): AutomaticAccountingProjection {
  const base = { accountCount: input.members.length, companyId: null, phase: null, periodId: null };
  if (input.batchStatus !== "conflict" && (input.unsettledMemberCount ?? 0) > 0) {
    const pending = input.unsettledMemberCount!;
    return { ...base, reason: `${BLOCKING_REASONS.members_unsettled} ${pending} ${pending === 1 ? "cuenta prop" : "cuentas prop"}.`,
      reasonCode: "members_unsettled", status: "blocked" };
  }
  if (input.batchStatus !== "ready") {
    return { ...base, reason: input.batchStatus === "conflict" ? BLOCKING_REASONS.batch_conflict : BLOCKING_REASONS.batch_unmatched, reasonCode: input.batchStatus === "conflict" ? "batch_conflict" : "batch_unmatched", status: "blocked" };
  }
  if (input.members.length !== input.technicalMemberCount) {
    const missing = Math.max(input.technicalMemberCount - input.members.length, 0);
    return {
      ...base,
      reason: `${BLOCKING_REASONS.members_missing} ${missing} de las ${input.technicalMemberCount} cuentas prop. Revisá su registro.`,
      reasonCode: "members_missing",
      status: "blocked",
    };
  }
  if (input.members.length === 0) {
    return { ...base, reason: BLOCKING_REASONS.no_members, reasonCode: "no_members", status: "blocked" };
  }

  const periodIds = new Set(input.members.map((member) => member.periodId));
  const companyIds = new Set(input.members.map((member) => member.companyId));
  if (input.members.some((member) => member.phase === null)) {
    return { ...base, reason: BLOCKING_REASONS.phase_missing, reasonCode: "phase_missing", status: "blocked" };
  }
  if (periodIds.size !== 1) return { ...base, reason: BLOCKING_REASONS.period_mismatch, reasonCode: "period_mismatch", status: "blocked" };
  if (companyIds.size !== 1) return { ...base, reason: BLOCKING_REASONS.company_mismatch, reasonCode: "company_mismatch", status: "blocked" };
  // Accounts in different rounds may share one coverage: each entry keeps its own
  // phase (batch members), the control keeps the leader's as reference.

  const periodId = input.members[0].periodId;
  const companyId = input.members[0].companyId;
  const phase = input.members[0].phase as Exclude<AutomaticAccountingMember["phase"], null>;
  const identified = { accountCount: input.members.length, companyId, periodId, phase };
  if (input.brokerResultConflict) {
    return { ...identified, reason: BLOCKING_REASONS.broker_result_conflict,
      reasonCode: "broker_result_conflict", status: "blocked" };
  }
  if (input.brokerOpeningBalanceInCents === null || input.brokerClosingBalanceInCents === null) {
    return { ...identified, reason: BLOCKING_REASONS.technical_balance_missing, reasonCode: "technical_balance_missing", status: "blocked" };
  }
  if (input.expectedOpeningBalanceInCents === null) {
    return { ...identified, reason: BLOCKING_REASONS.initial_broker_balance_missing, reasonCode: "initial_broker_balance_missing", status: "blocked" };
  }
  if (
    input.brokerBalanceScope !== "aggregate" &&
    input.brokerOpeningBalanceInCents !== input.expectedOpeningBalanceInCents && !input.brokerResultVerified
  ) {
    return { ...identified, reason: BLOCKING_REASONS.broker_balance_mismatch, reasonCode: "broker_balance_mismatch", status: "blocked" };
  }
  if (input.brokerClosingBalanceInCents - input.brokerOpeningBalanceInCents !== input.brokerResultInCents) {
    return { ...identified, reason: BLOCKING_REASONS.broker_result_mismatch, reasonCode: "broker_result_mismatch", status: "blocked" };
  }
  const distributed = input.members.reduce((total, member) => total + member.allocatedBrokerResultInCents, 0);
  if (distributed - input.brokerResultInCents !== 0 && Math.abs(distributed - input.brokerResultInCents) > input.members.length) {
    return { ...identified, reason: BLOCKING_REASONS.member_distribution_mismatch, reasonCode: "member_distribution_mismatch", status: "blocked" };
  }
  return { ...identified, reason: null, reasonCode: null, status: "shadow_ready" };
}
