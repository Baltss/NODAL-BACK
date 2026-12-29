import { describe, expect, it } from "vitest";

import type { FilaTelemetria } from "./estado-en-vivo";
import { armarTradesDeCuenta } from "./armar-trades";

function fila(id: number, eventType: FilaTelemetria["event_type"], occurredAt: string, payload: Record<string, unknown>, instrument: string | null = null, accountName = "Sim101"): FilaTelemetria {
  return { account_name: accountName, connection_name: "Ninja Mauri", event_type: eventType, id, instrument, occurred_at: occurredAt, payload };
}

describe("Ninja technical operations", () => {
  it("usa el inventario previo cuando Ninja envía la ejecución antes del primer saldo", () => {
    const trades = armarTradesDeCuenta([
      fila(2, "execution", "2026-09-15T12:18:23.000Z", {}, "NQ DEC26"),
      fila(3, "position", "2026-09-15T12:18:23.100Z", { marketPosition: "Long", quantity: 3 }, "NQ DEC26"),
      fila(4, "balance", "2026-09-15T12:18:24.000Z", { cashValue: 49_995.86, netLiquidation: 49_990 }),
      fila(5, "position", "2026-09-15T12:24:00.000Z", { marketPosition: "Flat", quantity: 0 }, "NQ DEC26"),
      fila(6, "balance", "2026-09-15T12:24:01.000Z", { cashValue: 48_002.72, netLiquidation: 48_002.72 }),
    ], new Date("2026-09-15T12:24:12.000Z"), 50_000);

    expect(trades[0]).toMatchObject({
      saldoFinal: 48_002.72,
      saldoInicial: 50_000,
      resultado: -1_997.28,
      estado: "closed",
    });
  });

  it("conserva el mínimo intradiario de Net Liquidation como evidencia de quema", () => {
    const trades = armarTradesDeCuenta([
      fila(1, "balance", "2026-09-15T12:18:22.000Z", { cashValue: 50_000, netLiquidation: 50_000 }),
      fila(2, "position", "2026-09-15T12:18:23.000Z", { marketPosition: "Long", quantity: 3 }, "NQ DEC26"),
      fila(3, "balance", "2026-09-15T12:23:59.000Z", { cashValue: 49_995.86, netLiquidation: 47_996.36 }),
      fila(4, "position", "2026-09-15T12:24:00.000Z", { marketPosition: "Flat", quantity: 0 }, "NQ DEC26"),
      fila(5, "balance", "2026-09-15T12:24:01.000Z", { cashValue: 48_002.72, netLiquidation: 48_002.72 }),
    ], new Date("2026-09-15T12:24:12.000Z"));

    expect(trades[0]).toMatchObject({
      minimoNetLiq: 47_996.36,
      minimoNetLiqAt: "2026-09-15T12:23:59.000Z",
    });
  });

  it("convierte una entrada y salida estabilizada en una operación cerrada", () => {
    const trades = armarTradesDeCuenta([
      fila(1, "balance", "2026-09-07T18:00:00.000Z", { cashValue: 100_000 }),
      fila(2, "execution", "2026-09-07T18:00:01.000Z", {}, "MNQ SEP26"),
      fila(3, "position", "2026-09-07T18:00:01.100Z", { marketPosition: "Long", quantity: 1 }, "MNQ SEP26"),
      fila(4, "execution", "2026-09-07T18:00:10.000Z", {}, "MNQ SEP26"),
      fila(5, "position", "2026-09-07T18:00:10.100Z", { marketPosition: "Flat", quantity: 0 }, "MNQ SEP26"),
      fila(6, "balance", "2026-09-07T18:00:11.000Z", { cashValue: 100_000.5 }),
    ], new Date("2026-09-07T18:00:22.000Z"));

    expect(trades).toEqual([expect.objectContaining({
      saldoFinal: 100_000.5,
      cantidadEjecuciones: 2,
      saldoInicial: 100_000,
      eventoAperturaId: 2,
      resultado: 0.5,
      estado: "closed",
    })]);
  });

  it("no cierra durante la ventana de estabilización", () => {
    const trades = armarTradesDeCuenta([
      fila(1, "balance", "2026-09-07T18:00:00.000Z", { cashValue: 100_000 }),
      fila(2, "position", "2026-09-07T18:00:01.000Z", { marketPosition: "Long", quantity: 1 }, "MNQ SEP26"),
      fila(3, "position", "2026-09-07T18:00:05.000Z", { marketPosition: "Flat", quantity: 0 }, "MNQ SEP26"),
      fila(4, "balance", "2026-09-07T18:00:06.000Z", { cashValue: 100_001 }),
    ], new Date("2026-09-07T18:00:12.000Z"));
    expect(trades[0].estado).toBe("settling");
  });

  it("incluye las comisiones descontadas instantes antes de informar la posición", () => {
    const trades = armarTradesDeCuenta([
      fila(1, "balance", "2026-09-11T18:55:07.000Z", { cashValue: 50_000, netLiquidation: 50_000 }),
      fila(2, "balance", "2026-09-11T18:56:28.711Z", { cashValue: 49_995.86, netLiquidation: 50_000 }),
      fila(3, "position", "2026-09-11T18:56:28.715Z", { marketPosition: "Long", quantity: 3 }, "NQ SEP26"),
      fila(4, "position", "2026-09-11T19:50:00.242Z", { marketPosition: "Flat", quantity: 0 }, "NQ SEP26"),
      fila(5, "balance", "2026-09-11T19:50:00.500Z", { cashValue: 47_747.72, netLiquidation: 47_747.72 }),
    ], new Date("2026-09-11T19:50:11.000Z"));

    expect(trades[0]).toEqual(expect.objectContaining({
      saldoFinal: 47_747.72,
      saldoInicial: 50_000,
      resultado: -2_252.28,
      estado: "closed",
    }));
  });

  it("recupera el saldo previo cuando la comisión llega entre ejecución y posición", () => {
    const trades = armarTradesDeCuenta([
      fila(1, "execution", "2026-10-27T16:54:31.046Z", { orderAction: "BuyToCover", price: 29_791.5, quantity: 1 }, "NQ DEC26"),
      fila(2, "balance", "2026-10-27T16:54:31.582Z", {
        cashValue: 1_862.23,
        netLiquidation: 1_863.61,
        realizedProfitLoss: 0,
        unrealizedProfitLoss: 0,
      }),
      fila(3, "position", "2026-10-27T16:54:32.395Z", { marketPosition: "Long", quantity: 1 }, "NQ DEC26"),
      fila(4, "position", "2026-10-27T17:03:32.256Z", { marketPosition: "Flat", quantity: 0 }, "NQ DEC26"),
      fila(5, "balance", "2026-10-27T17:03:33.564Z", { cashValue: 1_827.87, netLiquidation: 1_827.87 }),
    ], new Date("2026-10-27T17:03:45.000Z"), 1_862.23);

    expect(trades[0]).toEqual(expect.objectContaining({
      saldoFinal: 1_827.87,
      saldoInicial: 1_863.61,
      resultado: -35.74,
    }));
  });

  it("incluye la comisión aunque Ninja demore más de dos segundos en informar la posición", () => {
    const trades = armarTradesDeCuenta([
      fila(865082, "execution", "2026-10-29T14:23:04.506Z", {
        orderAction: "BuyToCover", price: 29_581.25, quantity: 1,
      }, "NQ DEC26", "2196146"),
      fila(865083, "balance", "2026-10-29T14:23:06.326Z", {
        cashValue: 1_762.17,
        netLiquidation: 1_763.55,
        realizedProfitLoss: 0,
        unrealizedProfitLoss: 0,
      }, null, "2196146"),
      fila(865093, "balance", "2026-10-29T14:23:07.608Z", {
        cashValue: 1_760.68,
        netLiquidation: 1_760.68,
        realizedProfitLoss: -2.87,
        unrealizedProfitLoss: 0,
      }, null, "2196146"),
      fila(865096, "position", "2026-10-29T14:23:07.866Z", {
        marketPosition: "Long", quantity: 1,
      }, "NQ DEC26", "2196146"),
      fila(865102, "execution", "2026-10-29T14:23:11.333Z", {
        orderAction: "Sell", price: 29_575.25, quantity: 1,
      }, "NQ DEC26", "2196146"),
      fila(865118, "position", "2026-10-29T14:23:14.805Z", {
        marketPosition: "Flat", quantity: 0,
      }, "NQ DEC26", "2196146"),
      fila(865124, "balance", "2026-10-29T14:23:16.812Z", {
        cashValue: 1_637.81,
        netLiquidation: 1_637.81,
        realizedProfitLoss: -125.74,
        unrealizedProfitLoss: 0,
      }, null, "2196146"),
    ], new Date("2026-10-29T14:23:27.000Z"), 1_763.55);

    expect(trades).toEqual([expect.objectContaining({
      saldoFinal: 1_637.81,
      cantidadEjecuciones: 2,
      saldoInicial: 1_763.55,
      eventoAperturaId: 865082,
      resultado: -125.74,
      estado: "closed",
    })]);
  });

  it("mantiene un mismo ciclo si vuelve a abrir antes de diez segundos", () => {
    const trades = armarTradesDeCuenta([
      fila(1, "balance", "2026-09-07T18:00:00.000Z", { cashValue: 100_000 }),
      fila(2, "position", "2026-09-07T18:00:01.000Z", { marketPosition: "Long", quantity: 1 }, "MNQ SEP26"),
      fila(3, "position", "2026-09-07T18:00:05.000Z", { marketPosition: "Flat", quantity: 0 }, "MNQ SEP26"),
      fila(4, "balance", "2026-09-07T18:00:06.000Z", { cashValue: 100_001 }),
      fila(5, "execution", "2026-09-07T18:00:09.000Z", {}, "MNQ SEP26"),
      fila(6, "position", "2026-09-07T18:00:09.100Z", { marketPosition: "Long", quantity: 1 }, "MNQ SEP26"),
    ], new Date("2026-09-07T18:00:30.000Z"));
    expect(trades).toHaveLength(1);
    expect(trades[0].estado).toBe("open");
  });

  it("separa una reversión cerrada en la cobertura y el trade accidental", () => {
    const trades = armarTradesDeCuenta([
      fila(1, "balance", "2026-10-27T17:08:54.000Z", { cashValue: 1_827.87, netLiquidation: 1_827.87 }),
      fila(2, "execution", "2026-10-27T17:08:56.849Z", { orderAction: "SellShort", price: 29_805.75, quantity: 1 }, "NQ DEC26"),
      fila(3, "position", "2026-10-27T17:08:55.771Z", { averagePrice: 29_805.75, marketPosition: "Short", quantity: 1 }, "NQ DEC26"),
      fila(4, "execution", "2026-10-27T17:11:07.631Z", { orderAction: "BuyToCover", price: 29_810.25, quantity: 1 }, "NQ DEC26"),
      fila(5, "position", "2026-10-27T17:11:07.374Z", { marketPosition: "Flat", quantity: 0 }, "NQ DEC26"),
      fila(6, "execution", "2026-10-27T17:11:08.726Z", { orderAction: "BuyToCover", price: 29_809.75, quantity: 1 }, "NQ DEC26"),
      fila(7, "position", "2026-10-27T17:11:07.820Z", { averagePrice: 29_809.75, marketPosition: "Long", quantity: 1 }, "NQ DEC26"),
      fila(8, "execution", "2026-10-27T17:11:10.288Z", { orderAction: "Sell", price: 29_807.25, quantity: 1 }, "NQ DEC26"),
      fila(9, "position", "2026-10-27T17:11:09.915Z", { marketPosition: "Flat", quantity: 0 }, "NQ DEC26"),
      fila(10, "balance", "2026-10-27T17:11:11.126Z", { cashValue: 1_676.39, netLiquidation: 1_676.39 }),
    ], new Date("2026-10-27T17:11:22.000Z"));

    expect(trades).toEqual([
      expect.objectContaining({
        saldoFinal: 1_732.13,
        direccion: "Short",
        saldoInicial: 1_827.87,
        eventoAperturaId: 3,
        resultado: -95.74,
      }),
      expect.objectContaining({
        saldoFinal: 1_676.39,
        direccion: "Long",
        saldoInicial: 1_732.13,
        eventoAperturaId: 7,
        resultado: -55.74,
      }),
    ]);
  });

  it("no inventa una operación nueva con una ejecución de cierre recibida después del saldo plano", () => {
    const trades = armarTradesDeCuenta([
      fila(1, "balance", "2026-09-28T15:07:20.000Z", { cashValue: 47_964.5, netLiquidation: 47_964.5 }),
      fila(2, "execution", "2026-09-28T15:07:20.165Z", { orderAction: "BuyToCover" }, "NQ DEC26"),
    ], new Date("2026-09-28T15:07:40.000Z"));

    expect(trades).toEqual([]);
  });

  it("procesa cinco cuentas simultáneas como cinco operaciones independientes", () => {
    const accountNames = ["TFY035", "TFY036", "TFY037", "TFY038", "TFY039"];
    const trades = accountNames.flatMap((accountName, index) => armarTradesDeCuenta([
      fila(index * 10 + 1, "balance", "2026-09-07T18:00:00.000Z", { cashValue: 50_000 + index }, null, accountName),
      fila(index * 10 + 2, "position", "2026-09-07T18:00:01.000Z", { marketPosition: "Long", quantity: 1 }, "MNQ SEP26", accountName),
      fila(index * 10 + 3, "position", "2026-09-07T18:00:05.000Z", { marketPosition: "Flat", quantity: 0 }, "MNQ SEP26", accountName),
      fila(index * 10 + 4, "balance", "2026-09-07T18:00:06.000Z", { cashValue: 50_100 + index }, null, accountName),
    ], new Date("2026-09-07T18:00:20.000Z")));

    expect(trades).toHaveLength(5);
    expect(trades.map((trade) => trade.accountName)).toEqual(accountNames);
    expect(trades.every((trade) => trade.resultado === 100 && trade.estado === "closed")).toBe(true);
  });
});

describe("casos reales de diciembre", () => {
  it("la lectura de reconexión (Net Liquidation en 0) no es un mínimo de quema", () => {
    const trades = armarTradesDeCuenta([
      fila(1, "balance", "2026-12-07T21:24:00.000Z", { cashValue: 17_547.74, netLiquidation: 17_547.74, unrealizedProfitLoss: 0 }),
      fila(2, "position", "2026-12-07T21:24:11.000Z", { marketPosition: "Short", quantity: 1 }, "NQ 03-27"),
      fila(3, "balance", "2026-12-07T21:25:00.000Z", { cashValue: 17_547.74, netLiquidation: 0, unrealizedProfitLoss: 0 }),
      fila(4, "balance", "2026-12-07T21:25:30.000Z", { cashValue: 0, netLiquidation: 0, unrealizedProfitLoss: 0 }),
      fila(5, "balance", "2026-12-07T21:26:00.000Z", { cashValue: 17_547.74, netLiquidation: 17_600, unrealizedProfitLoss: 52.26 }),
      fila(6, "position", "2026-12-07T21:30:00.000Z", { marketPosition: "Flat", quantity: 0 }, "NQ 03-27"),
      fila(7, "balance", "2026-12-07T21:30:01.000Z", { cashValue: 17_717, netLiquidation: 0, unrealizedProfitLoss: 0 }),
    ], new Date("2026-12-07T22:00:00.000Z"));

    expect(trades).toHaveLength(1);
    expect(trades[0]).toMatchObject({ minimoNetLiq: 17_600, saldoFinal: 17_717, resultado: 169.26, estado: "closed" });
  });

  it("una posición del copiador sin aviso de cierre no se traga el depósito ni el trade siguiente (Ale, 09/12)", () => {
    const trades = armarTradesDeCuenta([
      fila(1, "balance", "2026-12-09T15:18:00.000Z", { cashValue: 4_996, netLiquidation: 4_996, unrealizedProfitLoss: 0 }),
      fila(2, "position", "2026-12-09T15:18:15.000Z", { marketPosition: "Short", quantity: 3 }, "NQ 03-27"),
      fila(3, "balance", "2026-12-09T15:20:00.000Z", { cashValue: 4_987.39, netLiquidation: 5_552.39, unrealizedProfitLoss: 565 }),
      fila(4, "position", "2026-12-09T15:20:15.000Z", { marketPosition: "Flat", quantity: 0 }, "NQ 03-27"),
      // el copiador abre 1 contrato y su cierre nunca llega
      fila(5, "position", "2026-12-09T15:20:33.000Z", { marketPosition: "Long", quantity: 1 }, "NQ 03-27"),
      fila(51, "balance", "2026-12-09T15:21:00.000Z", { cashValue: 5_092.39, netLiquidation: 5_102.39, unrealizedProfitLoss: 10 }),
      fila(6, "balance", "2026-12-09T16:34:19.000Z", { cashValue: 5_086.56, netLiquidation: 0, unrealizedProfitLoss: 0 }),
      // depósito de 4.977 con el broker plano
      fila(7, "balance", "2026-12-09T17:19:00.000Z", { cashValue: 10_063.56, netLiquidation: 0, unrealizedProfitLoss: 0 }),
      // trade siguiente
      fila(8, "position", "2026-12-09T18:10:24.000Z", { marketPosition: "Long", quantity: 16 }, "NQ 03-27"),
      fila(9, "position", "2026-12-09T19:00:00.000Z", { marketPosition: "Flat", quantity: 0 }, "NQ 03-27"),
      fila(10, "balance", "2026-12-09T19:00:01.000Z", { cashValue: 12_115, netLiquidation: 12_115, unrealizedProfitLoss: 0 }),
    ], new Date("2026-12-09T20:00:00.000Z"));

    expect(trades).toHaveLength(2);
    expect(trades[0]).toMatchObject({ saldoInicial: 4_996, saldoFinal: 5_086.56, resultado: 90.56, estado: "closed" });
    expect(trades[1]).toMatchObject({ saldoInicial: 10_063.56, saldoFinal: 12_115, estado: "closed" });
  });

  it("un trade sin aviso de posición abierta cierra por sus ejecuciones y no toma un saldo inicial falso (Ale, 10/12)", () => {
    const x = (id: number, at: string, action: string, price: number) =>
      fila(id, "execution", `2026-12-10T${at}Z`, { orderAction: action, quantity: 1, price, executionId: `e${id}` }, "MNQ DEC26");
    const b = (id: number, at: string, cashValue: number, netLiquidation: number, unrealizedProfitLoss: number) =>
      fila(id, "balance", `2026-12-10T${at}Z`, { cashValue, netLiquidation, unrealizedProfitLoss });
    const trades = armarTradesDeCuenta([
      b(1, "14:30:00.000", 12_199.06, 0, 0),
      x(2, "14:37:49.150", "Buy", 25_700),
      // lectura intermedia incoherente justo después de la entrada (no es el saldo previo)
      b(21, "14:37:50.000", 12_198.12, 12_203.62, 0),
      b(3, "14:41:20.000", 12_198.12, 12_390.12, 194.5),
      x(4, "14:41:25.000", "Sell", 25_770),
      fila(5, "position", "2026-12-10T14:41:27.000Z", { marketPosition: "Flat", quantity: 0 }, "MNQ DEC26"),
      b(6, "14:41:28.000", 12_197.18, 12_340.62, 145),
      b(7, "14:41:29.000", 12_337.18, 12_482.18, 0),
      b(8, "14:41:30.000", 12_337.18, 12_337.18, 0),
      b(9, "15:35:15.000", 12_337.18, 0, 0),
      fila(10, "position", "2026-12-10T17:48:17.000Z", { marketPosition: "Short", quantity: 5 }, "NQ DEC26"),
      fila(11, "position", "2026-12-10T18:00:21.000Z", { marketPosition: "Flat", quantity: 0 }, "NQ DEC26"),
      b(12, "18:00:22.000", 18_033.48, 18_033.48, 0),
    ], new Date("2026-12-10T19:00:00.000Z"));

    expect(trades).toHaveLength(2);
    expect(trades[0]).toMatchObject({ direccion: "Long", saldoInicial: 12_199.06, saldoFinal: 12_337.18, resultado: 138.12, estado: "closed" });
    expect(trades[1]).toMatchObject({ saldoInicial: 12_337.18, saldoFinal: 18_033.48, estado: "closed" });
  });

  it("si Ninja reconecta con la posición ya abierta, el saldo previo es el del trade anterior (Ale, 17/12)", () => {
    const trades = armarTradesDeCuenta([
      fila(1, "balance", "2026-12-17T15:50:00.000Z", { cashValue: 9_698.4, netLiquidation: 9_698.4, unrealizedProfitLoss: 0 }),
      // reconexión: efectivo ya descontada la comisión de entrada, sin Net Liquidation
      fila(2, "balance", "2026-12-17T18:17:53.114Z", { cashValue: 9_674.9, netLiquidation: 0, unrealizedProfitLoss: 0 }),
      fila(3, "position", "2026-12-17T18:17:53.135Z", { marketPosition: "Long", quantity: 25 }, "MNQ MAR27"),
      fila(4, "balance", "2026-12-17T18:17:54.845Z", { cashValue: 9_674.9, netLiquidation: 10_529.9, unrealizedProfitLoss: 592.5 }),
      fila(5, "position", "2026-12-17T18:40:00.000Z", { marketPosition: "Flat", quantity: 0 }, "MNQ MAR27"),
      fila(6, "balance", "2026-12-17T18:40:01.000Z", { cashValue: 8_009.4, netLiquidation: 8_009.4, unrealizedProfitLoss: 0 }),
    ], new Date("2026-12-17T19:00:00.000Z"));

    expect(trades).toHaveLength(1);
    expect(trades[0]).toMatchObject({ saldoInicial: 9_698.4, saldoFinal: 8_009.4, resultado: -1_689, minimoNetLiq: 8_009.4 });
  });

  describe("plata que entra o sale con el trade abierto", () => {
    const saldo = (id: number, hora: string, cash: number, realizado: number, flotante = 0) =>
      fila(id, "balance", `2026-12-11T${hora}Z`, { cashValue: cash, netLiquidation: Math.round((cash + flotante) * 100) / 100, unrealizedProfitLoss: flotante, realizedProfitLoss: realizado });
    const ejecucion = (id: number, hora: string, orderAction: string, orderId: string) => fila(id, "execution", `2026-12-11T${hora}Z`, { executionId: `x${id}`, orderId, orderAction, quantity: 1, price: 26_500 }, "NQ 03-27");
    const posicion = (id: number, hora: string, marketPosition: string, quantity: number) => fila(id, "position", `2026-12-11T${hora}Z`, { marketPosition, quantity }, "NQ 03-27");
    /** Con las comisiones como las manda Ninja: primero baja el efectivo y enseguida el realizado. */
    const armar = (enMedio: FilaTelemetria[], efectivoFinal: number, realizadoFinal: number, realizadoPrevio = -2539) => armarTradesDeCuenta([
      saldo(1, "16:20:00.000", 20_000, realizadoPrevio),
      ejecucion(2, "16:22:47.340", "Buy", "22081685001"), saldo(3, "16:22:47.350", 19_998.62, realizadoPrevio), posicion(4, "16:22:47.360", "Long", 1), saldo(5, "16:22:47.400", 19_997.13, realizadoPrevio - 2.87, 10),
      ...enMedio,
      ejecucion(20, "16:31:30.940", "Sell", "22081685130"), posicion(21, "16:31:41.125", "Flat", 0), saldo(22, "16:31:41.200", efectivoFinal, realizadoFinal),
    ], new Date("2026-12-11T17:00:00Z"));

    it("un retiro en medio se separa del resultado (tu trade del 11/12: el efectivo subió 2.933 y ganó 4.993)", () => {
      const [trade] = armar([saldo(10, "16:25:00.000", 17_937.13, -2541.87, 900)], 22_933, 2_454);
      expect(trade).toMatchObject({ resultado: 4_993, saldoInicial: 20_000, saldoFinal: 22_933, dineroEnMedio: { at: "2026-12-11T16:25:00.000Z", monto: -2_060 }, orden: "22081685001", estado: "closed" });
    });
    it("un depósito también", () => {
      expect(armar([saldo(10, "16:25:00.000", 24_974.13, -2541.87, 900)], 25_477, -2_039)[0]).toMatchObject({ resultado: 500, dineroEnMedio: { monto: 4_977 } });
    });
    it("las comisiones, solas, no son un movimiento de plata", () => {
      expect(armar([], 20_500, -2_039)[0]).toMatchObject({ resultado: 500, dineroEnMedio: null });
    });
    it("al reconectar, el realizado en 0 no inventa un movimiento: hace falta ver el salto del efectivo", () => {
      expect(armar([saldo(10, "16:25:00.000", 19_997.13, 0, 900)], 20_500, 500)[0]).toMatchObject({ resultado: 500, dineroEnMedio: null });
    });
    it("si el proveedor no informa el realizado, la ganancia no se toma como un depósito", () => {
      const sinRealizado = (id: number, hora: string, cash: number) => saldo(id, hora, cash, 0);
      const [trade] = armarTradesDeCuenta([sinRealizado(1, "16:20:00.000", 20_000), ejecucion(2, "16:22:00.000", "Buy", "1"), posicion(3, "16:22:00.100", "Long", 1),
        ejecucion(4, "16:30:00.000", "Sell", "2"), posicion(5, "16:30:00.100", "Flat", 0), sinRealizado(6, "16:30:00.200", 20_500)], new Date("2026-12-11T17:00:00Z"));
      expect(trade).toMatchObject({ resultado: 500, dineroEnMedio: null });
    });
    it("de un día de trading a otro el realizado se reinicia y no se puede comparar", () => {
      const [trade] = armarTradesDeCuenta([saldo(1, "21:50:00.000", 20_000, 700), ejecucion(2, "21:55:00.000", "Buy", "1"), posicion(3, "21:55:00.100", "Long", 1), saldo(4, "21:56:00.000", 19_997, 697, 10),
        saldo(5, "22:05:00.000", 20_697, 697, 10), ejecucion(6, "22:10:00.000", "Sell", "2"), posicion(7, "22:10:00.100", "Flat", 0), saldo(8, "22:10:00.200", 21_200, 503)], new Date("2026-12-11T23:00:00Z"));
      expect(trade).toMatchObject({ resultado: 1_200, dineroEnMedio: null });
    });
  });
});
