import { describe, it, expect } from "vitest";
import { inspeccionarEvidenciaResultado, resultadoVerificado } from "./verificar-resultado";
import type { FilaTelemetria } from "./estado-en-vivo";
const hora=(n:number)=>`2026-11-13T15:00:${String(n).padStart(2,"0")}Z`;
const saldo=(id:number,realized:number):FilaTelemetria=>({id,event_type:"balance",occurred_at:hora(id),
  account_name:"b",connection_name:"c",instrument:null,payload:{cashValue:1000+realized,realizedProfitLoss:realized}});
const ejecucion=(id:number):FilaTelemetria=>({...saldo(id,0),event_type:"execution",instrument:"MNQ DEC26",payload:{quantity:1}});
const filas=[saldo(0,50),ejecucion(1),ejecucion(10),saldo(11,40)];
describe("independent session result",()=>{
  it("verifies a net loss independently of the expected accounting balance",()=>{
    expect(resultadoVerificado(filas,hora(1),hora(21),-10)).toBe(true);
  });
  it("never verifies a deposit included in the cash difference as profit",()=>{
    expect(resultadoVerificado(filas,hora(1),hora(21),490)).toBe(false);
  });
  it("requires prior and final realized readings and executions",()=>{
    expect(resultadoVerificado(filas.slice(1),hora(1),hora(21),-10)).toBe(false);
    expect(resultadoVerificado(filas.filter(r=>r.event_type==='balance'),hora(1),hora(21),-10)).toBe(false);
    expect(resultadoVerificado(filas,hora(1),null,-10)).toBe(false);
  });
  it("does not use a baseline from before a possible daily P&L reset",()=>{
    const priorDay = { ...saldo(0,50), occurred_at: "2026-11-12T23:59:59Z" };
    expect(resultadoVerificado([priorDay,...filas.slice(1)],hora(1),hora(21),-10)).toBe(false);
  });

  it("does not call a conflict when another trade starts inside the settlement wait", () => {
    // 689.26 closes at 10; a copier glitch opens at 12 and closes at 15 (+109.26).
    const mixed = [saldo(0, 0), ejecucion(1), ejecucion(10), ejecucion(12), ejecucion(15), saldo(16, 798.52)];
    expect(inspeccionarEvidenciaResultado(mixed, hora(1), hora(20), 689.26, hora(10))).toBe("unavailable");
    expect(inspeccionarEvidenciaResultado(mixed, hora(1), hora(20), 689.26)).toBe("conflict");
  });

  it("still flags a real mismatch when no other trade happened", () => {
    // A 500 deposit moves cash but not the realized counter.
    const deposit = [saldo(0, 50), ejecucion(1), ejecucion(10), { ...saldo(11, 40), payload: { cashValue: 1540, realizedProfitLoss: 40 } }];
    expect(inspeccionarEvidenciaResultado(deposit, hora(1), hora(21), 490, hora(10))).toBe("conflict");
  });

  it("does not call a conflict when copier fills reach the server after the reading", () => {
    // 674.26 closes at 10; a copier trade (-135.74) at 12 is not received yet.
    const late = [saldo(0, 0), ejecucion(1), ejecucion(10), saldo(16, 538.52)];
    expect(inspeccionarEvidenciaResultado(late, hora(1), hora(20), 674.26, hora(10))).toBe("unavailable");
  });
});
