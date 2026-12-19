import { describe, expect, it } from "vitest";

import type { NinjaTelemetryRow } from "./operation-probe";
import { buildNinjaTechnicalOperations } from "./technical-operation";

// Real broker 2234971 events of 2026-12-10 (trade with Alanis + Replikanto burst), trimmed to
// the rows that decide the outcome. Each NinjaTrader installation reports the same orders
// with different labels and timing, so both copies are kept.
type Compact =
  | [id: number, "x", time: string, action: string, quantity: number, price: number, executionId: string]
  | [id: number, "p", time: string, position: "Long" | "Short" | "Flat", quantity: number]
  | [id: number, "b", time: string, cash: number, netLiquidation: number, unrealized: number];

const day = (time: string) => `2026-12-10T${time}Z`;
function rows(events: readonly Compact[], instrument = "NQ DEC26"): NinjaTelemetryRow[] {
  return events.map((event) => {
    const base = { account_name: "2234971", connection_name: "Live", id: event[0], occurred_at: day(event[2]) };
    if (event[1] === "x") return { ...base, event_type: "execution", instrument,
      payload: { orderAction: event[3], quantity: event[4], price: event[5], executionId: event[6] } };
    if (event[1] === "p") return { ...base, event_type: "position", instrument,
      payload: { marketPosition: event[3], quantity: event[4] } };
    return { ...base, event_type: "balance", instrument: null,
      payload: { cashValue: event[3], netLiquidation: event[4], unrealizedProfitLoss: event[5] } };
  });
}

// Alanis' PC: SellShort/BuyToCover labels (even "BuyToCover" opening a long); the final
// BuyToCover of the copier burst never gets its Flat position report.
const alanisCopy: Compact[] = [
  [299377, "x", "17:58:44.938", "SellShort", 1, 26212, "210400557824"],
  [299395, "x", "17:58:44.938", "SellShort", 1, 26211.75, "210400558592"],
  [299384, "b", "17:58:45.099246", 17430.32, 17431.7, 0],
  [299387, "p", "17:58:45.208614", "Short", 1],
  [299388, "b", "17:58:45.213626", 17428.83, 17431.7, 0],
  [299396, "p", "17:58:45.341156", "Short", 2],
  [299397, "b", "17:58:45.344164", 17425.96, 17431.7, 0],
  [299430, "b", "17:58:46.859696", 17425.96, 17180.96, -195],
  [300700, "b", "18:00:59.406834", 17425.96, 18670.96, 1245],
  [300708, "b", "18:01:00.421572", 17425.96, 18670.96, 1385],
  [300709, "x", "18:01:00.876", "BuyToCover", 1, 26175.5, "210401508096"],
  [300717, "p", "18:01:00.957629", "Short", 1],
  [300718, "b", "18:01:01.002340", 17423.09, 18810.96, 1385],
  [300719, "x", "18:01:01.022", "BuyToCover", 1, 26175.5, "210401512192"],
  [300720, "p", "18:01:01.142206", "Flat", 0],
  [300721, "b", "18:01:01.145316", 18150.22, 18810.96, 1385],
  [300744, "b", "18:01:02.426136", 18875.22, 18875.22, 0],
  [300779, "x", "18:01:03.031", "BuyToCover", 2, 26176.25, "210401534464"],
  [300781, "p", "18:01:03.129825", "Long", 2],
  [300782, "b", "18:01:03.178984", 18869.48, 18875.22, 0],
  [300788, "b", "18:01:04.450568", 18869.48, 18859.48, 30],
  [300793, "b", "18:01:05.458914", 18869.48, 18899.48, -10],
  [300794, "x", "18:01:05.636", "Sell", 1, 26175, "210401559808"],
  [300807, "x", "18:01:05.636", "Sell", 1, 26174.75, "210401560064"],
  [300805, "p", "18:01:05.734832", "Long", 1],
  [300806, "b", "18:01:05.737841", 18866.61, 18859.48, -10],
  [300808, "p", "18:01:05.813091", "Flat", 0],
  [300809, "b", "18:01:05.816099", 18838.74, 18859.48, -10],
  [300810, "x", "18:01:05.982", "Sell", 1, 26175.75, "210401564416"],
  [300811, "p", "18:01:06.080531", "Short", 1],
  [300812, "b", "18:01:06.084545", 18805.87, 18859.48, -10],
  [300813, "x", "18:01:06.385", "BuyToCover", 1, 26178.5, "210401565440"],
  [300814, "b", "18:01:07.472556", 18748, 18750.87, 0],
  [300816, "b", "18:01:08.484197", 18748, 18748, 0],
];

// The user's PC: Buy/Sell labels; positions and balances arrive ~9.5 s after the fills,
// so the last position report ("Short 1") is stale and arrives after the account is flat.
const ownCopy: Compact[] = [
  [299378, "x", "17:58:44.938", "Sell", 1, 26212, "210400557824"],
  [299413, "x", "17:58:44.938", "Sell", 1, 26211.75, "210400558592"],
  [299410, "b", "17:58:54.439576", 17430.32, 17431.7, 0],
  [299411, "p", "17:58:54.544513", "Short", 1],
  [299412, "b", "17:58:54.547808", 17428.83, 17431.7, 0],
  [299414, "p", "17:58:54.608681", "Short", 2],
  [299415, "b", "17:58:54.611680", 17425.96, 17431.7, 0],
  [299424, "b", "17:58:56.421451", 17425.96, 17210.96, -175],
  [300641, "b", "18:01:00.702147", 17425.96, 18340.96, 935],
  [300711, "x", "18:01:00.876", "Buy", 1, 26175.5, "210401508096"],
  [300725, "x", "18:01:01.022", "Buy", 1, 26175.5, "210401512192"],
  [300648, "b", "18:01:01.714986", 17425.96, 18360.96, 915],
  [300780, "x", "18:01:03.031", "Buy", 2, 26176.25, "210401534464"],
  [300680, "b", "18:01:04.740971", 17425.96, 18420.96, 1085],
  [300795, "x", "18:01:05.636", "Sell", 1, 26175, "210401559808"],
  [300798, "x", "18:01:05.636", "Sell", 1, 26174.75, "210401560064"],
  [300801, "x", "18:01:05.982", "Sell", 1, 26175.75, "210401564416"],
  [300804, "x", "18:01:06.385", "Buy", 1, 26178.5, "210401565440"],
  [300688, "b", "18:01:06.768077", 17425.96, 18520.96, 1125],
  [300710, "b", "18:01:09.801125", 17425.96, 18670.96, 1415],
  [300723, "p", "18:01:10.209758", "Short", 1],
  [300724, "b", "18:01:10.213290", 17423.09, 18840.96, 1415],
  [300726, "p", "18:01:10.373375", "Flat", 0],
  [300727, "b", "18:01:10.375878", 18150.22, 18840.96, 1415],
  [300728, "b", "18:01:11.815249", 18875.22, 18875.22, 0],
  [300789, "p", "18:01:12.356018", "Long", 2],
  [300790, "b", "18:01:12.358023", 18869.48, 18875.22, 0],
  [300791, "b", "18:01:13.836128", 18869.48, 18879.48, 30],
  [300792, "b", "18:01:14.845012", 18869.48, 18899.48, 0],
  [300796, "p", "18:01:14.992216", "Long", 1],
  [300797, "b", "18:01:14.998544", 18866.61, 18869.48, 0],
  [300799, "p", "18:01:15.062318", "Flat", 0],
  [300800, "b", "18:01:15.065832", 18838.74, 18869.48, 0],
  [300802, "p", "18:01:15.318721", "Short", 1],
  [300803, "b", "18:01:15.322234", 18805.87, 18869.48, 0],
  [300815, "b", "18:01:16.876945", 18748, 18748, 0],
];

const build = (events: readonly Compact[], now: string) =>
  buildNinjaTechnicalOperations(rows(events), new Date(day(now)), 17431.7);

describe("cierre por ejecuciones netas (trade real del 10/12 con ráfaga del Replikanto)", () => {
  it("cierra la copia de la PC de Alanis aunque falte el aviso Flat final", () => {
    const operations = build(alanisCopy, "18:01:30.000");
    expect(operations).toHaveLength(1);
    expect(operations[0]).toMatchObject({
      status: "closed", flatAt: day("18:01:06.385"), openingBalance: 17431.7, closingBalance: 18748, result: 1316.3,
    });
  });

  it("cierra la copia de la PC propia aunque el último aviso de posición sea un 'Short 1' atrasado", () => {
    const operations = build(ownCopy, "18:01:40.000");
    expect(operations).toHaveLength(1);
    expect(operations[0]).toMatchObject({
      status: "closed", flatAt: day("18:01:06.385"), openingBalance: 17431.7, closingBalance: 18748, result: 1316.3,
    });
  });

  it("las dos copias del mismo broker llegan al mismo resultado", () => {
    expect([build(alanisCopy, "18:01:40.000")[0].result, build(ownCopy, "18:01:40.000")[0].result]).toEqual([1316.3, 1316.3]);
  });

  it("una pasada dentro de la espera lo deja 'asentándose' (no 'abierto') para que el latido lo cierre sin más eventos", () => {
    // The real pass ran a few seconds after the last event; NinjaTrader then sent nothing more.
    // Only a settling trade schedules the next pass, so it must not stay "open".
    expect(build(alanisCopy, "18:01:10.000")[0]).toMatchObject({ status: "settling", flatAt: day("18:01:06.385"), closingBalance: 18748 });
    expect(build(ownCopy, "18:01:20.000")[0]).toMatchObject({ status: "settling", flatAt: day("18:01:06.385"), closingBalance: 18748 });
  });

  it("respeta la espera de 10 segundos después del último evento", () => {
    expect(build(alanisCopy, "18:01:15.000")[0].status).not.toBe("closed");
    expect(build(ownCopy, "18:01:25.000")[0].status).not.toBe("closed");
  });

  it("no separa la ráfaga en tramos cuando una ejecución quedó fuera de todo tramo (protección 3)", () => {
    // Splitting by Flat reports would leave the last copier fill (−55) out and book it as cost.
    const operations = build(alanisCopy, "18:01:30.000");
    expect(operations.map((operation) => operation.result)).toEqual([1316.3]);
  });
});

describe("protecciones contra cierres falsos", () => {
  it("protección 1: una posición previa no se cierra aunque las ejecuciones de la ventana sumen cero", () => {
    // Short 1 was already open; inside the window a scalp buys 1 and sells 1. Floating P&L keeps moving.
    const operations = build([
      [1, "p", "15:00:00.000", "Short", 1],
      [2, "b", "15:00:00.100", 17000, 16950, -50],
      [3, "x", "15:00:05.000", "Buy", 1, 26100, "a"],
      [4, "x", "15:00:20.000", "Sell", 1, 26105, "b"],
      [5, "b", "15:00:21.000", 17090, 17020, -70],
      [6, "b", "15:00:22.000", 17090, 17030, -60],
    ], "15:01:00.000");
    expect(operations[0].status).toBe("open");
  });

  it("protección 1: no cierra si el último saldo no está asentado (Net Liquidation distinto del efectivo)", () => {
    const events: Compact[] = [...alanisCopy.slice(0, -1), [300816, "b", "18:01:08.484197", 18748, 18750.87, 0]];
    expect(build(events, "18:01:30.000")[0].status).not.toBe("closed");
  });

  it("protección 1: no cierra si la ganancia no realizada del último saldo no es cero", () => {
    // Settled cash (cash = Net Liquidation) but floating P&L still reported: only the P&L rule can stop it.
    const events: Compact[] = [...alanisCopy.slice(0, -1), [300816, "b", "18:01:08.484197", 18748, 18748, 5]];
    expect(build(events, "18:01:30.000")[0].status).not.toBe("closed");
  });

  it("protección 1: una posición informada después del último saldo plano sigue abierta", () => {
    const events: Compact[] = [...ownCopy, [300900, "p", "18:01:17.000000", "Short", 1]];
    expect(build(events, "18:01:40.000")[0].status).not.toBe("closed");
  });

  it("protección 2: una ejecución reenviada con el mismo executionId se cuenta una sola vez", () => {
    const events: Compact[] = [
      [1, "b", "16:00:00.000", 10000, 10000, 0],
      [2, "x", "16:00:01.000", "SellShort", 1, 26000, "e1"],
      [3, "p", "16:00:01.100", "Short", 1],
      [4, "x", "16:00:01.000", "SellShort", 1, 26000, "e1"],
      [5, "x", "16:00:30.000", "BuyToCover", 1, 25990, "e2"],
      [6, "b", "16:00:31.000", 10195.7, 10195.7, 0],
    ];
    expect(build(events, "16:01:00.000")[0]).toMatchObject({ status: "closed", closingBalance: 10195.7 });
  });

  it("protección 2: ejecuciones que no suman cero no cierran (faltan ejecuciones de cierre, caso NQ de Ale 09/12)", () => {
    const operations = build([
      [1, "b", "15:18:00.000", 4996, 4996, 0],
      [2, "x", "15:18:15.079", "Sell", 2, 26873, "s1"],
      [3, "x", "15:18:15.079", "Sell", 1, 26872.75, "s2"],
      [4, "p", "15:18:15.178", "Short", 2],
      [5, "p", "15:18:15.441", "Short", 3],
      [6, "b", "15:20:11.468", 4982.65, 4452.65, -530],
      [7, "p", "15:20:15.030", "Flat", 0],
      [8, "p", "15:20:33.181", "Long", 1],
      [9, "b", "15:20:35.464", 4939.43, 4944.43, 5],
      [10, "b", "15:20:41.857", 5086.56, 5086.56, 0],
    ], "15:30:00.000");
    expect(operations[0].status).toBe("open");
  });

  it("cierra por ejecuciones aunque NinjaTrader nunca informe la posición abierta; la dirección sale de la primera ejecución (Ale, 10/12)", () => {
    const operations = build([
      [1, "b", "16:00:00.000", 10000, 10000, 0],
      [2, "x", "16:00:01.000", "Buy", 1, 26000, "f1"],
      [3, "x", "16:00:20.000", "Sell", 1, 26010, "f2"],
      [4, "b", "16:00:21.000", 10195.7, 10195.7, 0],
    ], "16:01:00.000");
    expect(operations[0]).toMatchObject({ status: "closed", direction: "Long", quantity: 1, openingBalance: 10000, closingBalance: 10195.7 });
  });

  it("no cierra con una acción de orden desconocida", () => {
    const events: Compact[] = alanisCopy.map((event) =>
      // Replaces a sell: reading the unknown action as a sell would net to zero and close.
      event[0] === 300810 ? [300810, "x", "18:01:05.982", "Exercise", 1, 26175.75, "210401564416"] : event);
    expect(build(events, "18:01:30.000")[0].status).not.toBe("closed");
  });

  it("no cierra si un instrumento informó posición abierta sin ninguna ejecución", () => {
    const nq = rows([
      [1, "b", "16:00:00.000", 10000, 10000, 0],
      [2, "x", "16:00:01.000", "Buy", 1, 26000, "n1"],
      [3, "p", "16:00:01.100", "Long", 1],
      [4, "x", "16:00:20.000", "Sell", 1, 26010, "n2"],
    ]);
    const micro = rows([[5, "p", "16:00:02.100", "Long", 1]], "MNQ DEC26");
    const balance = rows([[7, "b", "16:00:21.000", 10195.7, 10195.7, 0]]);
    const operations = buildNinjaTechnicalOperations([...nq, ...micro, ...balance], new Date(day("16:01:00.000")), 10000);
    expect(operations[0].status).toBe("open");
  });

  it("no cierra si otro instrumento del mismo trade sigue con contratos abiertos", () => {
    const mixed = rows([
      [1, "b", "16:00:00.000", 10000, 10000, 0],
      [2, "x", "16:00:01.000", "Buy", 1, 26000, "n1"],
      [3, "p", "16:00:01.100", "Long", 1],
      [4, "x", "16:00:20.000", "Sell", 1, 26010, "n2"],
    ]);
    const micro = rows([
      [5, "x", "16:00:02.000", "Buy", 1, 26001, "m1"],
      [6, "p", "16:00:02.100", "Long", 1],
    ], "MNQ DEC26");
    const balance = rows([[7, "b", "16:00:21.000", 10195.7, 10195.7, 0]]);
    const operations = buildNinjaTechnicalOperations([...mixed, ...micro, ...balance], new Date(day("16:01:00.000")), 10000);
    expect(operations[0].status).toBe("open");
  });
});
