import { describe, expect, it } from "vitest";

import {
  detectNinjaAccountChanges,
  operationBurnedAccount,
  observeTrackedNinjaAccount,
  startTrackingNinjaAccount,
  type NewNinjaAccount,
} from "./account-transition-engine";

function account(externalAccountName: string, phase: NewNinjaAccount["phase"], balance = 50_000, companyCode = "LUCID"): NewNinjaAccount {
  return { accountSizeInCents: 5_000_000, balanceInCents: balance * 100, companyCode, externalAccountName, phase, product: "Flex" };
}

describe("pisos y objetivos del seguimiento Ninja", () => {
  it("mueve el piso de evaluación solo al comenzar otra jornada y nunca lo baja", () => {
    let tracked = startTrackingNinjaAccount(account("LFE1", "Evaluation"), "2026-08-24");
    tracked = observeTrackedNinjaAccount(tracked, 5_070_000, "2026-08-24");
    expect(tracked.burnFloorInCents).toBe(4_800_000);

    tracked = observeTrackedNinjaAccount(tracked, 5_030_000, "2026-08-25");
    expect(tracked.burnFloorInCents).toBe(4_870_000);

    tracked = observeTrackedNinjaAccount(tracked, 4_970_000, "2026-08-26");
    expect(tracked.burnFloorInCents).toBe(4_870_000);
  });

  it("recuerda que una evaluación alcanzó US$53.001 aunque luego baje", () => {
    let tracked = startTrackingNinjaAccount(account("LFE1", "Evaluation"), "2026-08-24");
    tracked = observeTrackedNinjaAccount(tracked, 5_300_100, "2026-08-24");
    tracked = observeTrackedNinjaAccount(tracked, 5_250_000, "2026-08-24");
    expect(tracked.reachedEvaluationTarget).toBe(true);
  });

  it("aplica LucidFlex funded por cierre EOD y conserva Topstep en tiempo real", () => {
    let lucid = startTrackingNinjaAccount(account("LFF1", "Funded"), "2026-08-24");
    lucid = observeTrackedNinjaAccount(lucid, 5_250_000, "2026-08-24");
    expect(lucid.burnFloorInCents).toBe(4_800_000);
    lucid = observeTrackedNinjaAccount(lucid, 5_180_000, "2026-08-25");
    expect(lucid.burnFloorInCents).toBe(5_010_000);

    let topstep = startTrackingNinjaAccount(account("EXPRESS-1", "Funded", 50_000, "TOPSTEP"), "2026-08-24");
    topstep = observeTrackedNinjaAccount(topstep, 5_200_000, "2026-08-24");
    expect(topstep.burnFloorInCents).toBe(5_010_000);
  });

  it("bloquea el MLL EOD de LucidFlex en 50.100 también durante evaluación", () => {
    let lucid = startTrackingNinjaAccount(account("LFE1", "Evaluation"), "2026-08-24");
    lucid = observeTrackedNinjaAccount(lucid, 5_300_000, "2026-08-24");
    lucid = observeTrackedNinjaAccount(lucid, 5_250_000, "2026-08-25");
    expect(lucid.highestEodBalanceInCents).toBe(5_300_000);
    expect(lucid.burnFloorInCents).toBe(5_010_000);
  });

  it("usa la regla versionada propia de la cuenta para calcular su piso", () => {
    let lucid = startTrackingNinjaAccount({
      ...account("LFE-VERSIONED", "Evaluation"),
      riskRule: {
        drawdownType: "EOD",
        lockedMaxLossBalanceInCents: 5_005_000,
        maxLossLimitInCents: 250_000,
        version: "test-rule",
      },
    }, "2026-11-10");
    expect(lucid.burnFloorInCents).toBe(4_750_000);
    lucid = observeTrackedNinjaAccount(lucid, 5_300_000, "2026-11-10");
    lucid = observeTrackedNinjaAccount(lucid, 5_200_000, "2026-11-11");
    expect(lucid.burnFloorInCents).toBe(5_005_000);
    expect(lucid.riskRule?.version).toBe("test-rule");
  });

  it("no mezcla vidas de programas con distinto tamaño", () => {
    const evaluation = startTrackingNinjaAccount(account("LFE1", "Evaluation", 53_001), "2026-08-24");
    const funded = { ...account("LFF1", "Funded"), accountSizeInCents: 10_000_000 };
    expect(detectNinjaAccountChanges([evaluation], [funded]).map((change) => change.kind)).toEqual([
      "review_disappearance",
      "new_account",
    ]);
  });

  it("aplica el trailing EOD de FTMO Growth 50K y lo bloquea en 50K", () => {
    let tracked = startTrackingNinjaAccount({
      ...account("FTMO157754", "Evaluation"),
      companyCode: "FTMO",
      product: "Growth",
    }, "2026-09-21");
    tracked = observeTrackedNinjaAccount(tracked, 5_150_000, "2026-09-21");
    tracked = observeTrackedNinjaAccount(tracked, 5_100_000, "2026-09-22");
    expect(tracked.burnFloorInCents).toBe(4_950_000);

    tracked = observeTrackedNinjaAccount(tracked, 5_300_000, "2026-09-22");
    expect(tracked.reachedEvaluationTarget).toBe(true);
    tracked = observeTrackedNinjaAccount(tracked, 5_250_000, "2026-09-23");
    expect(tracked.burnFloorInCents).toBe(5_000_000);
  });

  it("mantiene el trailing EOD de FTMO Growth al pasar a Sim-Funded", () => {
    let tracked = startTrackingNinjaAccount({
      ...account("FTMO-FUNDED-TEST", "Funded"),
      companyCode: "FTMO",
      product: "Growth",
    }, "2026-09-21");
    tracked = observeTrackedNinjaAccount(tracked, 5_240_000, "2026-09-21");
    tracked = observeTrackedNinjaAccount(tracked, 5_180_000, "2026-09-22");
    expect(tracked.burnFloorInCents).toBe(5_000_000);
  });
});
describe("cambios de inventario Ninja", () => {
  it("resuelve el ejemplo de cinco evaluaciones: tres pasan y dos quedan para revisar", () => {
    const old = [1, 2, 3, 4, 5].map((number) => startTrackingNinjaAccount(account(`LFE${number}`, "Evaluation"), "2026-08-24"));
    const disappeared = old.map((item, index) => observeTrackedNinjaAccount(item, index < 3 ? 5_300_100 : 4_800_000, "2026-08-24"));
    const appeared = [1, 2, 3].map((number) => account(`LFF${number}`, "Funded"));

    const changes = detectNinjaAccountChanges(disappeared, appeared);
    expect(changes.filter((change) => change.kind === "evaluation_to_funded" && change.automatic)).toHaveLength(3);
    // A disappearance never burns by itself: the burn comes from the closed trade.
    expect(changes.filter((change) => change.kind === "review_disappearance" && !change.automatic)).toHaveLength(2);
    expect(changes.some((change) => change.kind === "burned")).toBe(false);
  });

  it("enlaza las cinco Tradeify aunque el nombre comercial cambie de Select a Select Flex", () => {
    const disappeared = [1, 2, 3, 4, 5].map((number) => startTrackingNinjaAccount({
      ...account(`TDFYSL50${number}`, "Evaluation", 53_025.44, "TRADEFY"),
      product: "Select",
    }, "2026-09-17"));
    const appeared = [1, 2, 3, 4, 5].map((number) => ({
      ...account(`FTDFYSLX50${number}`, "Funded", 50_000, "TRADEFY"),
      product: "Select Flex",
    }));

    const changes = detectNinjaAccountChanges(disappeared, appeared);
    expect(changes).toHaveLength(5);
    expect(changes.every((change) => change.kind === "evaluation_to_funded" && change.automatic)).toBe(true);
  });

  it("crea una vida nueva al detectar un reset de evaluación", () => {
    const prior = observeTrackedNinjaAccount(
      startTrackingNinjaAccount(account("LFE05088021070001", "Evaluation"), "2026-08-24"),
      5_150_000,
      "2026-08-24",
    );
    expect(detectNinjaAccountChanges([prior], [account("LFE05088021070001", "Evaluation")])).toMatchObject([
      { automatic: true, kind: "reset", fromAccountName: "LFE05088021070001", toAccountName: "LFE05088021070001" },
    ]);
  });

  it("distingue un reset posterior a una quema", () => {
    const prior = observeTrackedNinjaAccount(
      startTrackingNinjaAccount(account("LFE1", "Evaluation"), "2026-08-24"),
      4_800_000,
      "2026-08-24",
    );
    expect(detectNinjaAccountChanges([prior], [account("LFE1", "Evaluation")])[0].kind).toBe("reset_after_burn");
  });

  it("exige confirmación humana para funded a live", () => {
    const funded = startTrackingNinjaAccount(account("LFF1", "Funded"), "2026-08-24");
    expect(detectNinjaAccountChanges([funded], [account("LFL1", "Live")])).toMatchObject([
      { automatic: false, kind: "funded_to_live_review" },
    ]);
  });

  it("no inventa el motivo de una desaparición o de una Live sin origen", () => {
    const evaluation = observeTrackedNinjaAccount(
      startTrackingNinjaAccount(account("LFE1", "Evaluation"), "2026-08-24"),
      5_150_000,
      "2026-08-24",
    );
    const changes = detectNinjaAccountChanges([evaluation], [account("LFL9", "Live")]);
    expect(changes.map((change) => [change.kind, change.automatic])).toEqual([
      ["review_disappearance", false],
      ["new_account", false],
    ]);
  });
});

describe("operationBurnedAccount", () => {
  it("does not burn a touch that closed above the floor (Alanis 30/11)", () => {
    expect(operationBurnedAccount(4_950_425, 5_118_400, 4_950_450)).toBe(false);
  });
  it("burns a touch that closed at or below the floor (Alanis 27/11)", () => {
    expect(operationBurnedAccount(4_790_950, 4_790_950, 4_800_000)).toBe(true);
    expect(operationBurnedAccount(4_800_000, 4_800_000, 4_800_000)).toBe(true);
  });
  it("does not burn without a closing balance or without a touch", () => {
    expect(operationBurnedAccount(4_790_950, null, 4_800_000)).toBe(false);
    expect(operationBurnedAccount(4_810_000, 4_790_000, 4_800_000)).toBe(false);
  });
});
