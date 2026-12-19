import { describe, expect, it } from "vitest";

import {
  detectarCambiosDeCuentas,
  tradeQuemoCuenta,
  observarCuentaSeguida,
  empezarASeguirCuenta,
  type CuentaNueva,
} from "./detectar-quemas-y-pases";

function cuenta(nombreCuentaExterno: string, fase: CuentaNueva["fase"], saldo = 50_000, codigoEmpresa = "LUCID"): CuentaNueva {
  return { tamanoEnCentavos: 5_000_000, saldoEnCentavos: saldo * 100, codigoEmpresa, nombreCuentaExterno, fase, producto: "Flex" };
}

describe("pisos y objetivos del seguimiento Ninja", () => {
  it("mueve el piso de evaluación solo al comenzar otra jornada y nunca lo baja", () => {
    let seguidas = empezarASeguirCuenta(cuenta("LFE1", "Evaluation"), "2026-08-24");
    seguidas = observarCuentaSeguida(seguidas, 5_070_000, "2026-08-24");
    expect(seguidas.pisoQuemaEnCentavos).toBe(4_800_000);

    seguidas = observarCuentaSeguida(seguidas, 5_030_000, "2026-08-25");
    expect(seguidas.pisoQuemaEnCentavos).toBe(4_870_000);

    seguidas = observarCuentaSeguida(seguidas, 4_970_000, "2026-08-26");
    expect(seguidas.pisoQuemaEnCentavos).toBe(4_870_000);
  });

  it("recuerda que una evaluación alcanzó US$53.001 aunque luego baje", () => {
    let seguidas = empezarASeguirCuenta(cuenta("LFE1", "Evaluation"), "2026-08-24");
    seguidas = observarCuentaSeguida(seguidas, 5_300_100, "2026-08-24");
    seguidas = observarCuentaSeguida(seguidas, 5_250_000, "2026-08-24");
    expect(seguidas.alcanzoObjetivo).toBe(true);
  });

  it("aplica LucidFlex funded por cierre EOD y conserva Topstep en tiempo real", () => {
    let lucid = empezarASeguirCuenta(cuenta("LFF1", "Funded"), "2026-08-24");
    lucid = observarCuentaSeguida(lucid, 5_250_000, "2026-08-24");
    expect(lucid.pisoQuemaEnCentavos).toBe(4_800_000);
    lucid = observarCuentaSeguida(lucid, 5_180_000, "2026-08-25");
    expect(lucid.pisoQuemaEnCentavos).toBe(5_010_000);

    let topstep = empezarASeguirCuenta(cuenta("EXPRESS-1", "Funded", 50_000, "TOPSTEP"), "2026-08-24");
    topstep = observarCuentaSeguida(topstep, 5_200_000, "2026-08-24");
    expect(topstep.pisoQuemaEnCentavos).toBe(5_010_000);
  });

  it("bloquea el MLL EOD de LucidFlex en 50.100 también durante evaluación", () => {
    let lucid = empezarASeguirCuenta(cuenta("LFE1", "Evaluation"), "2026-08-24");
    lucid = observarCuentaSeguida(lucid, 5_300_000, "2026-08-24");
    lucid = observarCuentaSeguida(lucid, 5_250_000, "2026-08-25");
    expect(lucid.maximoSaldoDiarioEnCentavos).toBe(5_300_000);
    expect(lucid.pisoQuemaEnCentavos).toBe(5_010_000);
  });

  it("usa la regla versionada propia de la cuenta para calcular su piso", () => {
    let lucid = empezarASeguirCuenta({
      ...cuenta("LFE-VERSIONED", "Evaluation"),
      reglaDeRiesgo: {
        tipoDrawdown: "EOD",
        saldoBloqueoPerdidaMaximaEnCentavos: 5_005_000,
        limitePerdidaMaximaEnCentavos: 250_000,
        version: "test-rule",
      },
    }, "2026-11-10");
    expect(lucid.pisoQuemaEnCentavos).toBe(4_750_000);
    lucid = observarCuentaSeguida(lucid, 5_300_000, "2026-11-10");
    lucid = observarCuentaSeguida(lucid, 5_200_000, "2026-11-11");
    expect(lucid.pisoQuemaEnCentavos).toBe(5_005_000);
    expect(lucid.reglaDeRiesgo?.version).toBe("test-rule");
  });

  it("no mezcla vidas de programas con distinto tamaño", () => {
    const evaluation = empezarASeguirCuenta(cuenta("LFE1", "Evaluation", 53_001), "2026-08-24");
    const funded = { ...cuenta("LFF1", "Funded"), tamanoEnCentavos: 10_000_000 };
    expect(detectarCambiosDeCuentas([evaluation], [funded]).map((cambio) => cambio.kind)).toEqual([
      "review_disappearance",
      "new_account",
    ]);
  });

  it("aplica el trailing EOD de FTMO Growth 50K y lo bloquea en 50K", () => {
    let seguidas = empezarASeguirCuenta({
      ...cuenta("FTMO157754", "Evaluation"),
      codigoEmpresa: "FTMO",
      producto: "Growth",
    }, "2026-09-21");
    seguidas = observarCuentaSeguida(seguidas, 5_150_000, "2026-09-21");
    seguidas = observarCuentaSeguida(seguidas, 5_100_000, "2026-09-22");
    expect(seguidas.pisoQuemaEnCentavos).toBe(4_950_000);

    seguidas = observarCuentaSeguida(seguidas, 5_300_000, "2026-09-22");
    expect(seguidas.alcanzoObjetivo).toBe(true);
    seguidas = observarCuentaSeguida(seguidas, 5_250_000, "2026-09-23");
    expect(seguidas.pisoQuemaEnCentavos).toBe(5_000_000);
  });

  it("mantiene el trailing EOD de FTMO Growth al pasar a Sim-Funded", () => {
    let seguidas = empezarASeguirCuenta({
      ...cuenta("FTMO-FUNDED-TEST", "Funded"),
      codigoEmpresa: "FTMO",
      producto: "Growth",
    }, "2026-09-21");
    seguidas = observarCuentaSeguida(seguidas, 5_240_000, "2026-09-21");
    seguidas = observarCuentaSeguida(seguidas, 5_180_000, "2026-09-22");
    expect(seguidas.pisoQuemaEnCentavos).toBe(5_000_000);
  });
});
describe("cambios de inventario Ninja", () => {
  it("resuelve el ejemplo de cinco evaluaciones: tres pasan y dos quedan para revisar", () => {
    const old = [1, 2, 3, 4, 5].map((number) => empezarASeguirCuenta(cuenta(`LFE${number}`, "Evaluation"), "2026-08-24"));
    const disappeared = old.map((item, index) => observarCuentaSeguida(item, index < 3 ? 5_300_100 : 4_800_000, "2026-08-24"));
    const appeared = [1, 2, 3].map((number) => cuenta(`LFF${number}`, "Funded"));

    const changes = detectarCambiosDeCuentas(disappeared, appeared);
    expect(changes.filter((cambio) => cambio.kind === "evaluation_to_funded" && cambio.automatico)).toHaveLength(3);
    // A disappearance never burns by itself: the burn comes from the closed trade.
    expect(changes.filter((cambio) => cambio.kind === "review_disappearance" && !cambio.automatico)).toHaveLength(2);
    expect(changes.some((cambio) => cambio.kind === "burned")).toBe(false);
  });

  it("enlaza las cinco Tradeify aunque el nombre comercial cambie de Select a Select Flex", () => {
    const disappeared = [1, 2, 3, 4, 5].map((number) => empezarASeguirCuenta({
      ...cuenta(`TDFYSL50${number}`, "Evaluation", 53_025.44, "TRADEFY"),
      producto: "Select",
    }, "2026-09-17"));
    const appeared = [1, 2, 3, 4, 5].map((number) => ({
      ...cuenta(`FTDFYSLX50${number}`, "Funded", 50_000, "TRADEFY"),
      producto: "Select Flex",
    }));

    const changes = detectarCambiosDeCuentas(disappeared, appeared);
    expect(changes).toHaveLength(5);
    expect(changes.every((cambio) => cambio.kind === "evaluation_to_funded" && cambio.automatico)).toBe(true);
  });

  it("crea una vida nueva al detectar un reset de evaluación", () => {
    const prior = observarCuentaSeguida(
      empezarASeguirCuenta(cuenta("LFE05088021070001", "Evaluation"), "2026-08-24"),
      5_150_000,
      "2026-08-24",
    );
    expect(detectarCambiosDeCuentas([prior], [cuenta("LFE05088021070001", "Evaluation")])).toMatchObject([
      { automatico: true, kind: "reset", cuentaOrigen: "LFE05088021070001", cuentaDestino: "LFE05088021070001" },
    ]);
  });

  it("distingue un reset posterior a una quema", () => {
    const prior = observarCuentaSeguida(
      empezarASeguirCuenta(cuenta("LFE1", "Evaluation"), "2026-08-24"),
      4_800_000,
      "2026-08-24",
    );
    expect(detectarCambiosDeCuentas([prior], [cuenta("LFE1", "Evaluation")])[0].kind).toBe("reset_after_burn");
  });

  it("exige confirmación humana para funded a live", () => {
    const funded = empezarASeguirCuenta(cuenta("LFF1", "Funded"), "2026-08-24");
    expect(detectarCambiosDeCuentas([funded], [cuenta("LFL1", "Live")])).toMatchObject([
      { automatico: false, kind: "funded_to_live_review" },
    ]);
  });

  it("no inventa el motivo de una desaparición o de una Live sin origen", () => {
    const evaluation = observarCuentaSeguida(
      empezarASeguirCuenta(cuenta("LFE1", "Evaluation"), "2026-08-24"),
      5_150_000,
      "2026-08-24",
    );
    const changes = detectarCambiosDeCuentas([evaluation], [cuenta("LFL9", "Live")]);
    expect(changes.map((cambio) => [cambio.kind, cambio.automatico])).toEqual([
      ["review_disappearance", false],
      ["new_account", false],
    ]);
  });
});

describe("operationBurnedAccount", () => {
  it("does not burn a touch that closed above the floor (Alanis 30/11)", () => {
    expect(tradeQuemoCuenta(4_950_425, 5_118_400, 4_950_450)).toBe(false);
  });
  it("burns a touch that closed at or below the floor (Alanis 27/11)", () => {
    expect(tradeQuemoCuenta(4_790_950, 4_790_950, 4_800_000)).toBe(true);
    expect(tradeQuemoCuenta(4_800_000, 4_800_000, 4_800_000)).toBe(true);
  });
  it("does not burn without a closing balance or without a touch", () => {
    expect(tradeQuemoCuenta(4_790_950, null, 4_800_000)).toBe(false);
    expect(tradeQuemoCuenta(4_810_000, 4_790_000, 4_800_000)).toBe(false);
  });
});
