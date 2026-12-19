export const VERSION_RIESGO_LUCID_FLEX_50K = "lucid-flex-50k-2026-11-10";

export const RIESGO_LUCID_FLEX_50K = Object.freeze({
  tamanoEnCentavos: 5_000_000,
  porcentajeConsistencia: 50,
  limitePerdidaDiariaEnCentavos: 120_000,
  modoLimitePerdidaDiaria: "soft" as const,
  tipoDrawdown: "EOD" as const,
  saldoBloqueoPerdidaMaximaEnCentavos: 5_010_000,
  limitePerdidaMaximaEnCentavos: 200_000,
  maximoMicros: 40,
  maximoMinis: 4,
  payoutsAPedido: true,
  objetivoGananciaEnCentavos: 300_000,
  version: VERSION_RIESGO_LUCID_FLEX_50K,
});

export function estadoDiarioLucidFlex(input: Readonly<{
  saldoActualEnCentavos: number;
  saldoPerdidaMaximaEnCentavos: number;
  saldoInicioSesionEnCentavos: number;
}>): "active" | "daily_locked" | "burned" {
  if (input.saldoActualEnCentavos <= input.saldoPerdidaMaximaEnCentavos) return "burned";
  return input.saldoInicioSesionEnCentavos - input.saldoActualEnCentavos
      >= RIESGO_LUCID_FLEX_50K.limitePerdidaDiariaEnCentavos
    ? "daily_locked"
    : "active";
}
