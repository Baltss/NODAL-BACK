import { describe, expect, it } from "vitest";
import { estadoDiarioLucidFlex } from "./riesgo-lucid-flex";

describe("LucidFlex 50K risk", () => {
  it("treats the USD 1,200 DLL as a daily lock, not a burn", () => {
    expect(estadoDiarioLucidFlex({
      saldoActualEnCentavos: 4_880_000,
      saldoPerdidaMaximaEnCentavos: 4_800_000,
      saldoInicioSesionEnCentavos: 5_000_000,
    })).toBe("daily_locked");
  });

  it("gives the hard MLL precedence over the daily lock", () => {
    expect(estadoDiarioLucidFlex({
      saldoActualEnCentavos: 4_800_000,
      saldoPerdidaMaximaEnCentavos: 4_800_000,
      saldoInicioSesionEnCentavos: 5_000_000,
    })).toBe("burned");
  });

  it("stays active below the daily loss cap", () => {
    expect(estadoDiarioLucidFlex({
      saldoActualEnCentavos: 4_880_001,
      saldoPerdidaMaximaEnCentavos: 4_800_000,
      saldoInicioSesionEnCentavos: 5_000_000,
    })).toBe("active");
  });
});
