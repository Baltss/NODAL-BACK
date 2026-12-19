import { describe, expect, it } from "vitest";

import type { NinjaTelemetryRow } from "./operation-probe";
import { buildNinjaTechnicalOperations } from "./technical-operation";

function row(id: number, eventType: NinjaTelemetryRow["event_type"], occurredAt: string, payload: Record<string, unknown>, instrument: string | null = null, accountName = "Sim101"): NinjaTelemetryRow {
  return { account_name: accountName, connection_name: "Ninja Mauri", event_type: eventType, id, instrument, occurred_at: occurredAt, payload };
}

describe("Ninja technical operations", () => {
  it("usa el inventario previo cuando Ninja envía la ejecución antes del primer saldo", () => {
    const operations = buildNinjaTechnicalOperations([
      row(2, "execution", "2026-09-15T12:18:23.000Z", {}, "NQ DEC26"),
      row(3, "position", "2026-09-15T12:18:23.100Z", { marketPosition: "Long", quantity: 3 }, "NQ DEC26"),
      row(4, "balance", "2026-09-15T12:18:24.000Z", { cashValue: 49_995.86, netLiquidation: 49_990 }),
      row(5, "position", "2026-09-15T12:24:00.000Z", { marketPosition: "Flat", quantity: 0 }, "NQ DEC26"),
      row(6, "balance", "2026-09-15T12:24:01.000Z", { cashValue: 48_002.72, netLiquidation: 48_002.72 }),
    ], new Date("2026-09-15T12:24:12.000Z"), 50_000);

    expect(operations[0]).toMatchObject({
      closingBalance: 48_002.72,
      openingBalance: 50_000,
      result: -1_997.28,
      status: "closed",
    });
  });

  it("conserva el mínimo intradiario de Net Liquidation como evidencia de quema", () => {
    const operations = buildNinjaTechnicalOperations([
      row(1, "balance", "2026-09-15T12:18:22.000Z", { cashValue: 50_000, netLiquidation: 50_000 }),
      row(2, "position", "2026-09-15T12:18:23.000Z", { marketPosition: "Long", quantity: 3 }, "NQ DEC26"),
      row(3, "balance", "2026-09-15T12:23:59.000Z", { cashValue: 49_995.86, netLiquidation: 47_996.36 }),
      row(4, "position", "2026-09-15T12:24:00.000Z", { marketPosition: "Flat", quantity: 0 }, "NQ DEC26"),
      row(5, "balance", "2026-09-15T12:24:01.000Z", { cashValue: 48_002.72, netLiquidation: 48_002.72 }),
    ], new Date("2026-09-15T12:24:12.000Z"));

    expect(operations[0]).toMatchObject({
      minimumNetLiquidation: 47_996.36,
      minimumNetLiquidationAt: "2026-09-15T12:23:59.000Z",
    });
  });

  it("convierte una entrada y salida estabilizada en una operación cerrada", () => {
    const operations = buildNinjaTechnicalOperations([
      row(1, "balance", "2026-09-07T18:00:00.000Z", { cashValue: 100_000 }),
      row(2, "execution", "2026-09-07T18:00:01.000Z", {}, "MNQ SEP26"),
      row(3, "position", "2026-09-07T18:00:01.100Z", { marketPosition: "Long", quantity: 1 }, "MNQ SEP26"),
      row(4, "execution", "2026-09-07T18:00:10.000Z", {}, "MNQ SEP26"),
      row(5, "position", "2026-09-07T18:00:10.100Z", { marketPosition: "Flat", quantity: 0 }, "MNQ SEP26"),
      row(6, "balance", "2026-09-07T18:00:11.000Z", { cashValue: 100_000.5 }),
    ], new Date("2026-09-07T18:00:22.000Z"));

    expect(operations).toEqual([expect.objectContaining({
      closingBalance: 100_000.5,
      executionCount: 2,
      openingBalance: 100_000,
      openingEventId: 2,
      result: 0.5,
      status: "closed",
    })]);
  });

  it("no cierra durante la ventana de estabilización", () => {
    const operations = buildNinjaTechnicalOperations([
      row(1, "balance", "2026-09-07T18:00:00.000Z", { cashValue: 100_000 }),
      row(2, "position", "2026-09-07T18:00:01.000Z", { marketPosition: "Long", quantity: 1 }, "MNQ SEP26"),
      row(3, "position", "2026-09-07T18:00:05.000Z", { marketPosition: "Flat", quantity: 0 }, "MNQ SEP26"),
      row(4, "balance", "2026-09-07T18:00:06.000Z", { cashValue: 100_001 }),
    ], new Date("2026-09-07T18:00:12.000Z"));
    expect(operations[0].status).toBe("settling");
  });

  it("incluye las comisiones descontadas instantes antes de informar la posición", () => {
    const operations = buildNinjaTechnicalOperations([
      row(1, "balance", "2026-09-11T18:55:07.000Z", { cashValue: 50_000, netLiquidation: 50_000 }),
      row(2, "balance", "2026-09-11T18:56:28.711Z", { cashValue: 49_995.86, netLiquidation: 50_000 }),
      row(3, "position", "2026-09-11T18:56:28.715Z", { marketPosition: "Long", quantity: 3 }, "NQ SEP26"),
      row(4, "position", "2026-09-11T19:50:00.242Z", { marketPosition: "Flat", quantity: 0 }, "NQ SEP26"),
      row(5, "balance", "2026-09-11T19:50:00.500Z", { cashValue: 47_747.72, netLiquidation: 47_747.72 }),
    ], new Date("2026-09-11T19:50:11.000Z"));

    expect(operations[0]).toEqual(expect.objectContaining({
      closingBalance: 47_747.72,
      openingBalance: 50_000,
      result: -2_252.28,
      status: "closed",
    }));
  });

  it("recupera el saldo previo cuando la comisión llega entre ejecución y posición", () => {
    const operations = buildNinjaTechnicalOperations([
      row(1, "execution", "2026-10-27T16:54:31.046Z", { orderAction: "BuyToCover", price: 29_791.5, quantity: 1 }, "NQ DEC26"),
      row(2, "balance", "2026-10-27T16:54:31.582Z", {
        cashValue: 1_862.23,
        netLiquidation: 1_863.61,
        realizedProfitLoss: 0,
        unrealizedProfitLoss: 0,
      }),
      row(3, "position", "2026-10-27T16:54:32.395Z", { marketPosition: "Long", quantity: 1 }, "NQ DEC26"),
      row(4, "position", "2026-10-27T17:03:32.256Z", { marketPosition: "Flat", quantity: 0 }, "NQ DEC26"),
      row(5, "balance", "2026-10-27T17:03:33.564Z", { cashValue: 1_827.87, netLiquidation: 1_827.87 }),
    ], new Date("2026-10-27T17:03:45.000Z"), 1_862.23);

    expect(operations[0]).toEqual(expect.objectContaining({
      closingBalance: 1_827.87,
      openingBalance: 1_863.61,
      result: -35.74,
    }));
  });

  it("incluye la comisión aunque Ninja demore más de dos segundos en informar la posición", () => {
    const operations = buildNinjaTechnicalOperations([
      row(865082, "execution", "2026-10-29T14:23:04.506Z", {
        orderAction: "BuyToCover", price: 29_581.25, quantity: 1,
      }, "NQ DEC26", "2196146"),
      row(865083, "balance", "2026-10-29T14:23:06.326Z", {
        cashValue: 1_762.17,
        netLiquidation: 1_763.55,
        realizedProfitLoss: 0,
        unrealizedProfitLoss: 0,
      }, null, "2196146"),
      row(865093, "balance", "2026-10-29T14:23:07.608Z", {
        cashValue: 1_760.68,
        netLiquidation: 1_760.68,
        realizedProfitLoss: -2.87,
        unrealizedProfitLoss: 0,
      }, null, "2196146"),
      row(865096, "position", "2026-10-29T14:23:07.866Z", {
        marketPosition: "Long", quantity: 1,
      }, "NQ DEC26", "2196146"),
      row(865102, "execution", "2026-10-29T14:23:11.333Z", {
        orderAction: "Sell", price: 29_575.25, quantity: 1,
      }, "NQ DEC26", "2196146"),
      row(865118, "position", "2026-10-29T14:23:14.805Z", {
        marketPosition: "Flat", quantity: 0,
      }, "NQ DEC26", "2196146"),
      row(865124, "balance", "2026-10-29T14:23:16.812Z", {
        cashValue: 1_637.81,
        netLiquidation: 1_637.81,
        realizedProfitLoss: -125.74,
        unrealizedProfitLoss: 0,
      }, null, "2196146"),
    ], new Date("2026-10-29T14:23:27.000Z"), 1_763.55);

    expect(operations).toEqual([expect.objectContaining({
      closingBalance: 1_637.81,
      executionCount: 2,
      openingBalance: 1_763.55,
      openingEventId: 865082,
      result: -125.74,
      status: "closed",
    })]);
  });

  it("mantiene un mismo ciclo si vuelve a abrir antes de diez segundos", () => {
    const operations = buildNinjaTechnicalOperations([
      row(1, "balance", "2026-09-07T18:00:00.000Z", { cashValue: 100_000 }),
      row(2, "position", "2026-09-07T18:00:01.000Z", { marketPosition: "Long", quantity: 1 }, "MNQ SEP26"),
      row(3, "position", "2026-09-07T18:00:05.000Z", { marketPosition: "Flat", quantity: 0 }, "MNQ SEP26"),
      row(4, "balance", "2026-09-07T18:00:06.000Z", { cashValue: 100_001 }),
      row(5, "execution", "2026-09-07T18:00:09.000Z", {}, "MNQ SEP26"),
      row(6, "position", "2026-09-07T18:00:09.100Z", { marketPosition: "Long", quantity: 1 }, "MNQ SEP26"),
    ], new Date("2026-09-07T18:00:30.000Z"));
    expect(operations).toHaveLength(1);
    expect(operations[0].status).toBe("open");
  });

  it("separa una reversión cerrada en la cobertura y el trade accidental", () => {
    const operations = buildNinjaTechnicalOperations([
      row(1, "balance", "2026-10-27T17:08:54.000Z", { cashValue: 1_827.87, netLiquidation: 1_827.87 }),
      row(2, "execution", "2026-10-27T17:08:56.849Z", { orderAction: "SellShort", price: 29_805.75, quantity: 1 }, "NQ DEC26"),
      row(3, "position", "2026-10-27T17:08:55.771Z", { averagePrice: 29_805.75, marketPosition: "Short", quantity: 1 }, "NQ DEC26"),
      row(4, "execution", "2026-10-27T17:11:07.631Z", { orderAction: "BuyToCover", price: 29_810.25, quantity: 1 }, "NQ DEC26"),
      row(5, "position", "2026-10-27T17:11:07.374Z", { marketPosition: "Flat", quantity: 0 }, "NQ DEC26"),
      row(6, "execution", "2026-10-27T17:11:08.726Z", { orderAction: "BuyToCover", price: 29_809.75, quantity: 1 }, "NQ DEC26"),
      row(7, "position", "2026-10-27T17:11:07.820Z", { averagePrice: 29_809.75, marketPosition: "Long", quantity: 1 }, "NQ DEC26"),
      row(8, "execution", "2026-10-27T17:11:10.288Z", { orderAction: "Sell", price: 29_807.25, quantity: 1 }, "NQ DEC26"),
      row(9, "position", "2026-10-27T17:11:09.915Z", { marketPosition: "Flat", quantity: 0 }, "NQ DEC26"),
      row(10, "balance", "2026-10-27T17:11:11.126Z", { cashValue: 1_676.39, netLiquidation: 1_676.39 }),
    ], new Date("2026-10-27T17:11:22.000Z"));

    expect(operations).toEqual([
      expect.objectContaining({
        closingBalance: 1_732.13,
        direction: "Short",
        openingBalance: 1_827.87,
        openingEventId: 3,
        result: -95.74,
      }),
      expect.objectContaining({
        closingBalance: 1_676.39,
        direction: "Long",
        openingBalance: 1_732.13,
        openingEventId: 7,
        result: -55.74,
      }),
    ]);
  });

  it("no inventa una operación nueva con una ejecución de cierre recibida después del saldo plano", () => {
    const operations = buildNinjaTechnicalOperations([
      row(1, "balance", "2026-09-28T15:07:20.000Z", { cashValue: 47_964.5, netLiquidation: 47_964.5 }),
      row(2, "execution", "2026-09-28T15:07:20.165Z", { orderAction: "BuyToCover" }, "NQ DEC26"),
    ], new Date("2026-09-28T15:07:40.000Z"));

    expect(operations).toEqual([]);
  });

  it("procesa cinco cuentas simultáneas como cinco operaciones independientes", () => {
    const accountNames = ["TFY035", "TFY036", "TFY037", "TFY038", "TFY039"];
    const operations = accountNames.flatMap((accountName, index) => buildNinjaTechnicalOperations([
      row(index * 10 + 1, "balance", "2026-09-07T18:00:00.000Z", { cashValue: 50_000 + index }, null, accountName),
      row(index * 10 + 2, "position", "2026-09-07T18:00:01.000Z", { marketPosition: "Long", quantity: 1 }, "MNQ SEP26", accountName),
      row(index * 10 + 3, "position", "2026-09-07T18:00:05.000Z", { marketPosition: "Flat", quantity: 0 }, "MNQ SEP26", accountName),
      row(index * 10 + 4, "balance", "2026-09-07T18:00:06.000Z", { cashValue: 50_100 + index }, null, accountName),
    ], new Date("2026-09-07T18:00:20.000Z")));

    expect(operations).toHaveLength(5);
    expect(operations.map((operation) => operation.accountName)).toEqual(accountNames);
    expect(operations.every((operation) => operation.result === 100 && operation.status === "closed")).toBe(true);
  });
});

describe("casos reales de diciembre", () => {
  it("la lectura de reconexión (Net Liquidation en 0) no es un mínimo de quema", () => {
    const operations = buildNinjaTechnicalOperations([
      row(1, "balance", "2026-12-07T21:24:00.000Z", { cashValue: 17_547.74, netLiquidation: 17_547.74, unrealizedProfitLoss: 0 }),
      row(2, "position", "2026-12-07T21:24:11.000Z", { marketPosition: "Short", quantity: 1 }, "NQ 03-27"),
      row(3, "balance", "2026-12-07T21:25:00.000Z", { cashValue: 17_547.74, netLiquidation: 0, unrealizedProfitLoss: 0 }),
      row(4, "balance", "2026-12-07T21:25:30.000Z", { cashValue: 0, netLiquidation: 0, unrealizedProfitLoss: 0 }),
      row(5, "balance", "2026-12-07T21:26:00.000Z", { cashValue: 17_547.74, netLiquidation: 17_600, unrealizedProfitLoss: 52.26 }),
      row(6, "position", "2026-12-07T21:30:00.000Z", { marketPosition: "Flat", quantity: 0 }, "NQ 03-27"),
      row(7, "balance", "2026-12-07T21:30:01.000Z", { cashValue: 17_717, netLiquidation: 0, unrealizedProfitLoss: 0 }),
    ], new Date("2026-12-07T22:00:00.000Z"));

    expect(operations).toHaveLength(1);
    expect(operations[0]).toMatchObject({ minimumNetLiquidation: 17_600, closingBalance: 17_717, result: 169.26, status: "closed" });
  });

  it("una posición del copiador sin aviso de cierre no se traga el depósito ni el trade siguiente (Ale, 09/12)", () => {
    const operations = buildNinjaTechnicalOperations([
      row(1, "balance", "2026-12-09T15:18:00.000Z", { cashValue: 4_996, netLiquidation: 4_996, unrealizedProfitLoss: 0 }),
      row(2, "position", "2026-12-09T15:18:15.000Z", { marketPosition: "Short", quantity: 3 }, "NQ 03-27"),
      row(3, "balance", "2026-12-09T15:20:00.000Z", { cashValue: 4_987.39, netLiquidation: 5_552.39, unrealizedProfitLoss: 565 }),
      row(4, "position", "2026-12-09T15:20:15.000Z", { marketPosition: "Flat", quantity: 0 }, "NQ 03-27"),
      // el copiador abre 1 contrato y su cierre nunca llega
      row(5, "position", "2026-12-09T15:20:33.000Z", { marketPosition: "Long", quantity: 1 }, "NQ 03-27"),
      row(51, "balance", "2026-12-09T15:21:00.000Z", { cashValue: 5_092.39, netLiquidation: 5_102.39, unrealizedProfitLoss: 10 }),
      row(6, "balance", "2026-12-09T16:34:19.000Z", { cashValue: 5_086.56, netLiquidation: 0, unrealizedProfitLoss: 0 }),
      // depósito de 4.977 con el broker plano
      row(7, "balance", "2026-12-09T17:19:00.000Z", { cashValue: 10_063.56, netLiquidation: 0, unrealizedProfitLoss: 0 }),
      // trade siguiente
      row(8, "position", "2026-12-09T18:10:24.000Z", { marketPosition: "Long", quantity: 16 }, "NQ 03-27"),
      row(9, "position", "2026-12-09T19:00:00.000Z", { marketPosition: "Flat", quantity: 0 }, "NQ 03-27"),
      row(10, "balance", "2026-12-09T19:00:01.000Z", { cashValue: 12_115, netLiquidation: 12_115, unrealizedProfitLoss: 0 }),
    ], new Date("2026-12-09T20:00:00.000Z"));

    expect(operations).toHaveLength(2);
    expect(operations[0]).toMatchObject({ openingBalance: 4_996, closingBalance: 5_086.56, result: 90.56, status: "closed" });
    expect(operations[1]).toMatchObject({ openingBalance: 10_063.56, closingBalance: 12_115, status: "closed" });
  });

  it("un trade sin aviso de posición abierta cierra por sus ejecuciones y no toma un saldo inicial falso (Ale, 10/12)", () => {
    const x = (id: number, at: string, action: string, price: number) =>
      row(id, "execution", `2026-12-10T${at}Z`, { orderAction: action, quantity: 1, price, executionId: `e${id}` }, "MNQ DEC26");
    const b = (id: number, at: string, cashValue: number, netLiquidation: number, unrealizedProfitLoss: number) =>
      row(id, "balance", `2026-12-10T${at}Z`, { cashValue, netLiquidation, unrealizedProfitLoss });
    const operations = buildNinjaTechnicalOperations([
      b(1, "14:30:00.000", 12_199.06, 0, 0),
      x(2, "14:37:49.150", "Buy", 25_700),
      // lectura intermedia incoherente justo después de la entrada (no es el saldo previo)
      b(21, "14:37:50.000", 12_198.12, 12_203.62, 0),
      b(3, "14:41:20.000", 12_198.12, 12_390.12, 194.5),
      x(4, "14:41:25.000", "Sell", 25_770),
      row(5, "position", "2026-12-10T14:41:27.000Z", { marketPosition: "Flat", quantity: 0 }, "MNQ DEC26"),
      b(6, "14:41:28.000", 12_197.18, 12_340.62, 145),
      b(7, "14:41:29.000", 12_337.18, 12_482.18, 0),
      b(8, "14:41:30.000", 12_337.18, 12_337.18, 0),
      b(9, "15:35:15.000", 12_337.18, 0, 0),
      row(10, "position", "2026-12-10T17:48:17.000Z", { marketPosition: "Short", quantity: 5 }, "NQ DEC26"),
      row(11, "position", "2026-12-10T18:00:21.000Z", { marketPosition: "Flat", quantity: 0 }, "NQ DEC26"),
      b(12, "18:00:22.000", 18_033.48, 18_033.48, 0),
    ], new Date("2026-12-10T19:00:00.000Z"));

    expect(operations).toHaveLength(2);
    expect(operations[0]).toMatchObject({ direction: "Long", openingBalance: 12_199.06, closingBalance: 12_337.18, result: 138.12, status: "closed" });
    expect(operations[1]).toMatchObject({ openingBalance: 12_337.18, closingBalance: 18_033.48, status: "closed" });
  });

  it("si Ninja reconecta con la posición ya abierta, el saldo previo es el del trade anterior (Ale, 17/12)", () => {
    const operations = buildNinjaTechnicalOperations([
      row(1, "balance", "2026-12-17T15:50:00.000Z", { cashValue: 9_698.4, netLiquidation: 9_698.4, unrealizedProfitLoss: 0 }),
      // reconexión: efectivo ya descontada la comisión de entrada, sin Net Liquidation
      row(2, "balance", "2026-12-17T18:17:53.114Z", { cashValue: 9_674.9, netLiquidation: 0, unrealizedProfitLoss: 0 }),
      row(3, "position", "2026-12-17T18:17:53.135Z", { marketPosition: "Long", quantity: 25 }, "MNQ MAR27"),
      row(4, "balance", "2026-12-17T18:17:54.845Z", { cashValue: 9_674.9, netLiquidation: 10_529.9, unrealizedProfitLoss: 592.5 }),
      row(5, "position", "2026-12-17T18:40:00.000Z", { marketPosition: "Flat", quantity: 0 }, "MNQ MAR27"),
      row(6, "balance", "2026-12-17T18:40:01.000Z", { cashValue: 8_009.4, netLiquidation: 8_009.4, unrealizedProfitLoss: 0 }),
    ], new Date("2026-12-17T19:00:00.000Z"));

    expect(operations).toHaveLength(1);
    expect(operations[0]).toMatchObject({ openingBalance: 9_698.4, closingBalance: 8_009.4, result: -1_689, minimumNetLiquidation: 8_009.4 });
  });
});
