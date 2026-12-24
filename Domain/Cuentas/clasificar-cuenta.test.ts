import { describe, expect, it } from "vitest";

import type { CuentaEnInventario } from "./validar-inventario";
import { clasificarCuenta, tieneReglaDeRiesgoAprobada } from "./clasificar-cuenta";

function cuenta(accountName: string, connectionName = "Ninja"): CuentaEnInventario {
  return {
    accountName, cashValue: null, connectionName, connectionStatus: "Connected",
    netLiquidation: null, providerName: "Provider31", realizedProfitLoss: null,
    totalCashBalance: null, unrealizedProfitLoss: null,
  };
}

describe("classifyNinjaAccount", () => {
  it("reconoce una cuenta Lucid Flex de evaluación y sugiere la fecha argentina", () => {
    expect(clasificarCuenta(cuenta("LFE05088021070001", "Lucid"), "2026-08-27T01:30:00Z")).toEqual({
      accountName: "LFE05088021070001", tamanoEnCentavos: 5_000_000, empresa: "Lucid", codigoEmpresa: "LUCID", connectionName: "Lucid",
      vistaPrimeraVezAt: "2026-08-27T01:30:00Z", fase: "Evaluation", producto: "Flex", fechaCompraSugerida: "2026-08-26", type: "prop",
    });
  });

  it.each([
    ["LFF05088021070001", "Lucid", "LUCID", "Funded", "Flex"],
    ["LFL05088021070001", "Lucid", "LUCID", "Live", "Flex"],
    ["LMX05864398090001", "Lucid", "LUCID", "Evaluation", "MAXX"],
    ["LMXF05864398090001", "Lucid", "LUCID", "Funded", "MAXX"],
    ["LMXL05864398090001", "Lucid", "LUCID", "Live", "MAXX"],
    ["MFFUEVRPD506724052", "My Funded Futures", "MFF", "Evaluation", "Rapid EOD"],
    ["MFFUSFREOD506724056", "My Funded Futures", "MFF", "Funded", "Rapid EOD"],
    ["50KTC-V2-577166-1", "Topstep", "TOPSTEP", "Evaluation", "Trading Combine"],
    ["EXPRESS-V2-CT-577166-1", "Topstep", "TOPSTEP", "Funded", "Express"],
    ["TOPX577166", "Topstep", "TOPSTEP", "Live", null],
    ["FFF396922", "Funded Futures Family", "FFF", "Evaluation", "Prime 50K"],
    ["FFFUNDED922746", "Funded Futures Family", "FFF", "Funded", "Prime 50K"],
    ["FTMO157754", "FTMO", "FTMO", "Evaluation", "Growth"],
    ["FTMO384610", "FTMO", "FTMO", "Evaluation", "Growth"],
    ["FTMO314114", "FTMO", "FTMO", "Evaluation", "Growth"],
    ["TDFYSL50123456", "Tradeify", "TRADEFY", "Evaluation", "Select"],
    ["FTDFYSLX50123456", "Tradeify", "TRADEFY", "Funded", "Select Flex"],
    ["TAKEPROFIT123456", "Take Profit Trader", "TPT", "Evaluation", null],
    ["TAKEPROFITPRO123456", "Take Profit Trader", "TPT", "Funded", "PRO"],
  ] as const)("clasifica %s sin confundir prefijos solapados", (name, empresa, codigoEmpresa, fase, producto) => {
    expect(clasificarCuenta(cuenta(name), "2026-08-26T12:00:00Z")).toMatchObject({ tamanoEnCentavos: 5_000_000, empresa, codigoEmpresa, fase, producto, type: "prop" });
  });

  it("reconoce las evaluaciones Tradeify de 25K usadas en el inicio simplificado", () => {
    expect(clasificarCuenta(cuenta("TDFYSL25759067926", "Tradefy - Juli"), "2026-10-23T15:53:13Z")).toMatchObject({
      tamanoEnCentavos: 2_500_000,
      empresa: "Tradeify",
      codigoEmpresa: "TRADEFY",
      fase: "Evaluation",
      producto: "Select",
      type: "prop",
    });
  });

  it("no inventa clasificación para nomenclaturas ambiguas o no confirmadas", () => {
    expect(clasificarCuenta(cuenta("2080996"), "2026-08-26T12:00:00Z").type).toBe("numeric");
    expect(clasificarCuenta(cuenta("FN***"), "2026-08-26T12:00:00Z").type).toBe("unknown");
    expect(clasificarCuenta(cuenta("MFFULIVE506724"), "2026-08-26T12:00:00Z").type).toBe("unknown");
  });

  it("todo lo que diga sim o demo en la cuenta o en la conexión es simulación", () => {
    expect(clasificarCuenta(cuenta("Sim101"), "2026-08-26T12:00:00Z").type).toBe("simulator");
    expect(clasificarCuenta(cuenta("Simbroker", "En Vivo"), "2026-09-28T12:00:00Z").type).toBe("simulator");
    expect(clasificarCuenta(cuenta("Sim202"), "2026-09-28T12:00:00Z").type).toBe("simulator");
    expect(clasificarCuenta(cuenta("SimpleAccount"), "2026-09-28T12:00:00Z").type).toBe("simulator");
    expect(clasificarCuenta(cuenta("SimSim102", "Live"), "2026-12-24T12:00:00Z").type).toBe("simulator");
    expect(clasificarCuenta(cuenta("DEMO9402572", "Rithmic"), "2026-12-24T12:00:00Z").type).toBe("simulator");
    // Por la conexión, aunque la cuenta parezca real.
    expect(clasificarCuenta(cuenta("2234971", "Simulación"), "2026-12-24T12:00:00Z").type).toBe("simulator");
    expect(clasificarCuenta(cuenta("LFE05096653910096", "Lucid demo"), "2026-12-24T12:00:00Z").type).toBe("simulator");
    expect(clasificarCuenta(cuenta("LFE05096653910096", "Lucid - Baltss"), "2026-12-24T12:00:00Z").type).toBe("prop");
    expect(clasificarCuenta(cuenta("LFE-NO-CONFIRMADA"), "2026-08-26T12:00:00Z").type).toBe("unknown");
    expect(clasificarCuenta(cuenta("FFFUNDEDABCDEF"), "2026-08-26T12:00:00Z").type).toBe("unknown");
    expect(clasificarCuenta(cuenta("FTMO-157754"), "2026-08-26T12:00:00Z").type).toBe("unknown");
    expect(clasificarCuenta(cuenta("XFTMO157754"), "2026-08-26T12:00:00Z").type).toBe("unknown");
  });

  it("detecta la nomenclatura aprobada como FTMO Futures Growth 50K", () => {
    const detected = clasificarCuenta(cuenta("FTMO157754", "FTMO NinjaTrader"), "2026-09-21T12:00:00Z");
    expect(detected).toMatchObject({
      tamanoEnCentavos: 5_000_000,
      empresa: "FTMO",
      codigoEmpresa: "FTMO",
      fase: "Evaluation",
      producto: "Growth",
      type: "prop",
    });
    expect(tieneReglaDeRiesgoAprobada(detected)).toBe(true);
  });

  it("las evaluaciones MFF con prefijo MFFUEVREOD (cuentas de Lorena) son prop", () => {
    expect(clasificarCuenta(cuenta("MFFUEVREOD781466001", "MFFU"), "2026-12-01T12:00:00Z")).toMatchObject({ type: "prop", codigoEmpresa: "MFF", fase: "Evaluation", producto: "Rapid EOD" });
  });
});
