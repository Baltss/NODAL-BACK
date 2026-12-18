import { describe, it, expect } from "vitest";
import { inspectNinjaSessionResultEvidence, verifiesNinjaSessionResult } from "./result-evidence";
import type { NinjaTelemetryRow } from "./operation-probe";
const time=(n:number)=>`2026-11-13T15:00:${String(n).padStart(2,"0")}Z`;
const balance=(id:number,realized:number):NinjaTelemetryRow=>({id,event_type:"balance",occurred_at:time(id),
  account_name:"b",connection_name:"c",instrument:null,payload:{cashValue:1000+realized,realizedProfitLoss:realized}});
const execution=(id:number):NinjaTelemetryRow=>({...balance(id,0),event_type:"execution",instrument:"MNQ DEC26",payload:{quantity:1}});
const rows=[balance(0,50),execution(1),execution(10),balance(11,40)];
describe("independent session result",()=>{
  it("verifies a net loss independently of the expected accounting balance",()=>{
    expect(verifiesNinjaSessionResult(rows,time(1),time(21),-10)).toBe(true);
  });
  it("never verifies a deposit included in the cash difference as profit",()=>{
    expect(verifiesNinjaSessionResult(rows,time(1),time(21),490)).toBe(false);
  });
  it("requires prior and final realized readings and executions",()=>{
    expect(verifiesNinjaSessionResult(rows.slice(1),time(1),time(21),-10)).toBe(false);
    expect(verifiesNinjaSessionResult(rows.filter(r=>r.event_type==='balance'),time(1),time(21),-10)).toBe(false);
    expect(verifiesNinjaSessionResult(rows,time(1),null,-10)).toBe(false);
  });
  it("does not use a baseline from before a possible daily P&L reset",()=>{
    const priorDay = { ...balance(0,50), occurred_at: "2026-11-12T23:59:59Z" };
    expect(verifiesNinjaSessionResult([priorDay,...rows.slice(1)],time(1),time(21),-10)).toBe(false);
  });

  it("does not call a conflict when another trade starts inside the settlement wait", () => {
    // 689.26 closes at 10; a copier glitch opens at 12 and closes at 15 (+109.26).
    const mixed = [balance(0, 0), execution(1), execution(10), execution(12), execution(15), balance(16, 798.52)];
    expect(inspectNinjaSessionResultEvidence(mixed, time(1), time(20), 689.26, time(10))).toBe("unavailable");
    expect(inspectNinjaSessionResultEvidence(mixed, time(1), time(20), 689.26)).toBe("conflict");
  });

  it("still flags a real mismatch when no other trade happened", () => {
    // A 500 deposit moves cash but not the realized counter.
    const deposit = [balance(0, 50), execution(1), execution(10), { ...balance(11, 40), payload: { cashValue: 1540, realizedProfitLoss: 40 } }];
    expect(inspectNinjaSessionResultEvidence(deposit, time(1), time(21), 490, time(10))).toBe("conflict");
  });

  it("does not call a conflict when copier fills reach the server after the reading", () => {
    // 674.26 closes at 10; a copier trade (-135.74) at 12 is not received yet.
    const late = [balance(0, 0), execution(1), execution(10), balance(16, 538.52)];
    expect(inspectNinjaSessionResultEvidence(late, time(1), time(20), 674.26, time(10))).toBe("unavailable");
  });
});
