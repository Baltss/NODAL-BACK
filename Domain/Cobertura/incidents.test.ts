import { describe, expect, it } from "vitest";

import { BLOCKING_REASONS } from "./automatic-accounting-projection";
import { blockingReasonCode, movementIncidents } from "./incidents";

const base = { allocationPending: false, blockingReason: null, gapCents: null, isUncovered: false, sessionStatus: "closed" };

describe("movement incidents", () => {
  it("reads every blocking reason back, including the ones with counts", () => {
    for (const [code, text] of Object.entries(BLOCKING_REASONS)) expect(blockingReasonCode(text)).toBe(code);
    expect(blockingReasonCode("Falta confirmar el cierre de 2 cuentas prop.")).toBe("members_unsettled");
    expect(blockingReasonCode("No se pudo vincular 1 de las 5 cuentas prop. Revisá su registro.")).toBe("members_missing");
    expect(blockingReasonCode("Algo nuevo")).toBeNull();
  });

  it("offers to justify a balance gap, saying which way the money went", () => {
    const [gap] = movementIncidents({ ...base, gapCents: -206000, blockingReason: BLOCKING_REASONS.broker_result_conflict });
    expect(gap.fixes).toEqual(["justify", "result"]);
    expect(gap.why).toContain("salieron del broker");
    expect(movementIncidents({ ...base, gapCents: -206000, blockingReason: BLOCKING_REASONS.broker_result_conflict })).toHaveLength(1);
  });

  it("gives every known blocking reason at least one way out", () => {
    for (const text of Object.values(BLOCKING_REASONS)) for (const gapCents of [null, 100]) {
      const incidents = movementIncidents({ ...base, blockingReason: text, gapCents });
      expect(incidents.length).toBeGreaterThan(0);
      expect(incidents.every((incident) => incident.fixes.length > 0)).toBe(true);
    }
  });

  it("asks for accounts on an uncovered or pending movement with no known reason", () => {
    expect(movementIncidents({ ...base, isUncovered: true }).map((i) => i.fixes)).toEqual([["accounts", "broker"]]);
    expect(movementIncidents({ ...base, allocationPending: true, blockingReason: "Algo nuevo" })).toHaveLength(1);
  });

  it("offers to close a trade NinjaTrader left open", () => {
    expect(movementIncidents({ ...base, sessionStatus: "open" }).flatMap((i) => i.fixes)).toEqual(["close_trade"]);
  });

  it("has nothing to report on a clean movement", () => {
    expect(movementIncidents(base)).toEqual([]);
  });

  it("treats a justified gap (0) as settled and only asks for what is still missing", () => {
    // Baltazar's #69 after justifying the 2060 withdrawal: still pending accounts.
    const incidents = movementIncidents({ ...base, allocationPending: true, gapCents: 0, blockingReason: BLOCKING_REASONS.broker_result_conflict });
    expect(incidents.map((i) => i.fixes)).toEqual([["accounts", "broker"]]);
  });

  it("does not second-guess a clean trade with a computed gap", () => {
    expect(movementIncidents({ ...base, gapCents: -239300 })).toEqual([]);
    expect(movementIncidents({ ...base, gapCents: -239300, syncIssueReason: "Diferencia anterior" })).toHaveLength(1);
  });
});
