import { describe, expect, it } from "vitest";

import { armarEstadoEnVivo, type FilaTelemetria } from "./estado-en-vivo";

function fila(id: number, eventType: FilaTelemetria["event_type"], occurredAt: string, payload: Record<string, unknown>, instrument = "NQ 12-26"): FilaTelemetria {
  return { account_name: "Broker Ivo", connection_name: "Ninja Ivo", event_type: eventType, id, instrument: eventType === "balance" ? null : instrument, occurred_at: occurredAt, payload };
}

describe("Ninja operation probe", () => {
  const closure = { account_name: "Broker Ivo", connection_name: "Ninja Ivo", opened_at: "2026-09-07T18:00:00.000Z",
    flat_at: "2026-09-07T18:00:05.000Z", settled_at: "2026-09-07T18:00:16.000Z", estado: "closed", instrumentos: ["NQ 12-26"] };
  const staleRows = () => [fila(1, "position", closure.opened_at, { marketPosition: "Long", quantity: 2 }),
    fila(2, "balance", "2026-09-07T18:00:06.000Z", { cashValue: 51503, netLiquidation: 51503 })];
  it("reflects a verified server closure without requiring a fabricated Flat event", () => {
    expect(armarEstadoEnVivo(staleRows(), new Date("2026-09-07T18:01:00Z"), [closure])[0]).toMatchObject({ estado: "ready", posicionesAbiertas: 0 });
  });
  it("does not hide a newer execution or position", () => {
    for (const event of [fila(3, "execution", "2026-09-07T18:00:07Z", {}), fila(3, "position", "2026-09-07T18:00:07Z", { marketPosition: "Long", quantity: 1 })]) {
      expect(armarEstadoEnVivo([...staleRows(), event], new Date("2026-09-07T18:01:00Z"), [closure])[0].estado).toBe("open");
    }
  });
  it("does not hide an instrument absent from the closed session", () => {
    const filas = [...staleRows(), fila(3, "position", "2026-09-07T18:00:01Z", { marketPosition: "Long", quantity: 1 }, "ES 12-26")];
    expect(armarEstadoEnVivo(filas, new Date("2026-09-07T18:01:00Z"), [closure])[0].posicionesAbiertas).toBe(1);
  });
  it("preserves a newer open technical session", () => {
    const open = { ...closure, opened_at: "2026-09-07T18:00:07Z", estado: "open", flat_at: null, settled_at: null };
    expect(armarEstadoEnVivo(staleRows(), new Date("2026-09-07T18:01:00Z"), [closure, open])[0].estado).toBe("open");
  });
  it("mantiene abierta una operación hasta que todas las posiciones quedan Flat", () => {
    const resultado = armarEstadoEnVivo([
      fila(1, "position", "2026-09-07T18:00:00.000Z", { marketPosition: "Long", quantity: 1 }),
      fila(2, "position", "2026-09-07T18:00:01.000Z", { marketPosition: "Short", quantity: 1 }, "ES 12-26"),
      fila(3, "position", "2026-09-07T18:00:02.000Z", { marketPosition: "Flat", quantity: 0 }),
    ], new Date("2026-09-07T18:01:00.000Z"));
    expect(resultado[0].estado).toBe("open");
    expect(resultado[0].posicionesAbiertas).toBe(1);
  });

  it("exige Flat, un saldo posterior y una ventana quieta", () => {
    const filas = [
      fila(1, "position", "2026-09-07T18:00:00.000Z", { marketPosition: "Long", quantity: 1 }),
      fila(2, "position", "2026-09-07T18:00:05.000Z", { marketPosition: "Flat", quantity: 0 }),
      fila(3, "balance", "2026-09-07T18:00:06.000Z", { cashValue: 50_100, netLiquidation: 50_100 }),
    ];
    expect(armarEstadoEnVivo(filas, new Date("2026-09-07T18:00:12.000Z"))[0].estado).toBe("settling");
    expect(armarEstadoEnVivo(filas, new Date("2026-09-07T18:00:17.000Z"))[0].estado).toBe("ready");
  });

  it("no usa por sí sola la igualdad entre CashValue y NetLiquidation", () => {
    const resultado = armarEstadoEnVivo([
      fila(1, "position", "2026-09-07T18:00:00.000Z", { marketPosition: "Long", quantity: 1 }),
      fila(2, "balance", "2026-09-07T18:00:20.000Z", { cashValue: 50_000, netLiquidation: 50_000 }),
    ], new Date("2026-09-07T18:01:00.000Z"));
    expect(resultado[0].estado).toBe("open");
  });
});

