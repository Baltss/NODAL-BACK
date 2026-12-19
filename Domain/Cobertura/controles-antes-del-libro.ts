export type MiembroControl = Readonly<{
  cuentaId: string;
  resultadoBrokerRepartidoEnCentavos: number;
  empresaId: string;
  periodoId: string;
  fase: "Evaluacion" | "Primera vuelta" | "Segunda vuelta" | "Tercera vuelta" | "Cuarta vuelta" | "Quinta vuelta" | null;
}>;

export type ResultadoControles = Readonly<{
  cantidadCuentas: number;
  empresaId: string | null;
  fase: Exclude<MiembroControl["fase"], null> | null;
  periodoId: string | null;
  motivo: string | null;
  codigoMotivo: CodigoBloqueo | null;
  estado: "blocked" | "shadow_ready";
}>;

type Input = Readonly<{
  estadoCobertura: "conflict" | "ready" | "unmatched";
  alcanceSaldoBroker?: "aggregate" | "single";
  saldoFinalBrokerEnCentavos: number | null;
  saldoInicialBrokerEnCentavos: number | null;
  resultadoBrokerEnCentavos: number;
  resultadoBrokerVerificado?: boolean;
  conflictoResultadoBroker?: boolean;
  saldoInicialEsperadoEnCentavos: number | null;
  miembros: readonly MiembroControl[];
  cantidadMiembrosTecnicos: number;
  cantidadMiembrosSinAsentar?: number;
}>;

/** El texto de cada motivo de bloqueo; las incidencias recuperan el código desde acá. */
export const MOTIVOS_DE_BLOQUEO = {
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

export type CodigoBloqueo = keyof typeof MOTIVOS_DE_BLOQUEO;

export function controlarAntesDelLibro(input: Input): ResultadoControles {
  const base = { cantidadCuentas: input.miembros.length, empresaId: null, fase: null, periodoId: null };
  if (input.estadoCobertura !== "conflict" && (input.cantidadMiembrosSinAsentar ?? 0) > 0) {
    const pending = input.cantidadMiembrosSinAsentar!;
    return { ...base, motivo: `${MOTIVOS_DE_BLOQUEO.members_unsettled} ${pending} ${pending === 1 ? "cuenta prop" : "cuentas prop"}.`,
      codigoMotivo: "members_unsettled", estado: "blocked" };
  }
  if (input.estadoCobertura !== "ready") {
    return { ...base, motivo: input.estadoCobertura === "conflict" ? MOTIVOS_DE_BLOQUEO.batch_conflict : MOTIVOS_DE_BLOQUEO.batch_unmatched, codigoMotivo: input.estadoCobertura === "conflict" ? "batch_conflict" : "batch_unmatched", estado: "blocked" };
  }
  if (input.miembros.length !== input.cantidadMiembrosTecnicos) {
    const missing = Math.max(input.cantidadMiembrosTecnicos - input.miembros.length, 0);
    return {
      ...base,
      motivo: `${MOTIVOS_DE_BLOQUEO.members_missing} ${missing} de las ${input.cantidadMiembrosTecnicos} cuentas prop. Revisá su registro.`,
      codigoMotivo: "members_missing",
      estado: "blocked",
    };
  }
  if (input.miembros.length === 0) {
    return { ...base, motivo: MOTIVOS_DE_BLOQUEO.no_members, codigoMotivo: "no_members", estado: "blocked" };
  }

  const periodIds = new Set(input.miembros.map((member) => member.periodoId));
  const companyIds = new Set(input.miembros.map((member) => member.empresaId));
  if (input.miembros.some((member) => member.fase === null)) {
    return { ...base, motivo: MOTIVOS_DE_BLOQUEO.phase_missing, codigoMotivo: "phase_missing", estado: "blocked" };
  }
  if (periodIds.size !== 1) return { ...base, motivo: MOTIVOS_DE_BLOQUEO.period_mismatch, codigoMotivo: "period_mismatch", estado: "blocked" };
  if (companyIds.size !== 1) return { ...base, motivo: MOTIVOS_DE_BLOQUEO.company_mismatch, codigoMotivo: "company_mismatch", estado: "blocked" };
  // Cuentas en vueltas distintas pueden compartir una cobertura: cada asiento guarda
  // su propia fase y el control toma la del líder como referencia.

  const periodoId = input.miembros[0].periodoId;
  const empresaId = input.miembros[0].empresaId;
  const fase = input.miembros[0].fase as Exclude<MiembroControl["fase"], null>;
  const identified = { cantidadCuentas: input.miembros.length, empresaId, periodoId, fase };
  if (input.conflictoResultadoBroker) {
    return { ...identified, motivo: MOTIVOS_DE_BLOQUEO.broker_result_conflict,
      codigoMotivo: "broker_result_conflict", estado: "blocked" };
  }
  if (input.saldoInicialBrokerEnCentavos === null || input.saldoFinalBrokerEnCentavos === null) {
    return { ...identified, motivo: MOTIVOS_DE_BLOQUEO.technical_balance_missing, codigoMotivo: "technical_balance_missing", estado: "blocked" };
  }
  if (input.saldoInicialEsperadoEnCentavos === null) {
    return { ...identified, motivo: MOTIVOS_DE_BLOQUEO.initial_broker_balance_missing, codigoMotivo: "initial_broker_balance_missing", estado: "blocked" };
  }
  if (
    input.alcanceSaldoBroker !== "aggregate" &&
    input.saldoInicialBrokerEnCentavos !== input.saldoInicialEsperadoEnCentavos && !input.resultadoBrokerVerificado
  ) {
    return { ...identified, motivo: MOTIVOS_DE_BLOQUEO.broker_balance_mismatch, codigoMotivo: "broker_balance_mismatch", estado: "blocked" };
  }
  if (input.saldoFinalBrokerEnCentavos - input.saldoInicialBrokerEnCentavos !== input.resultadoBrokerEnCentavos) {
    return { ...identified, motivo: MOTIVOS_DE_BLOQUEO.broker_result_mismatch, codigoMotivo: "broker_result_mismatch", estado: "blocked" };
  }
  const distributed = input.miembros.reduce((total, member) => total + member.resultadoBrokerRepartidoEnCentavos, 0);
  if (distributed - input.resultadoBrokerEnCentavos !== 0 && Math.abs(distributed - input.resultadoBrokerEnCentavos) > input.miembros.length) {
    return { ...identified, motivo: MOTIVOS_DE_BLOQUEO.member_distribution_mismatch, codigoMotivo: "member_distribution_mismatch", estado: "blocked" };
  }
  return { ...identified, motivo: null, codigoMotivo: null, estado: "shadow_ready" };
}
