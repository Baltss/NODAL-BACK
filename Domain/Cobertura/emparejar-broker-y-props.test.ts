import { describe, expect, it } from "vitest";

import {
  conflictosDeCuentaBroker,
  contarPropsDelBroker,
  emparejarBrokerYProps,
  type TradeClasificado,
} from "./emparejar-broker-y-props";

function trade(input: Partial<TradeClasificado> & Pick<TradeClasificado, "accountName" | "direccion" | "quantity" | "rol">): TradeClasificado {
  return {
    cuentaId: input.rol === "prop" ? `cuenta-${input.accountName}` : null,
    pcId: "ninja-installation",
    saldoFinal: 50_100,
    connectionName: "Ninja Mauri",
    cantidadEjecuciones: 2,
    planoAt: "2026-09-08T14:00:10.000Z",
    instrumentos: ["MNQ DEC26"],
    ultimoEventoAt: "2026-09-08T14:00:11.000Z",
    minimoNetLiq: 49_900,
    minimoNetLiqAt: "2026-09-08T14:00:09.000Z",
    abiertoAt: "2026-09-08T14:00:01.000Z",
    saldoInicial: 50_000,
    eventoAperturaId: Number(input.accountName.replace(/\D/g, "")) || 1,
    resultado: 100,
    asentadoAt: "2026-09-08T14:00:21.000Z",
    estado: "closed",
    ...input,
  };
}

describe("automatic operation batches", () => {
  it("keeps broker and props together across accounting destinations of one identity installation", () => {
    const broker = trade({ accountName: "broker", direccion: "Short", quantity: 1, rol: "broker", conectorOrigenId: "titular" });
    const prop = trade({ accountName: "prop", direccion: "Long", quantity: 1, rol: "prop", conectorOrigenId: "identity" });
    expect(emparejarBrokerYProps([broker, prop])[0].props.map((p) => p.accountName)).toEqual(["prop"]);
  });

  it("does not attach another installation's props while its broker data is missing", () => {
    const broker = trade({ accountName: "broker", direccion: "Short", quantity: 1, rol: "broker" });
    const own = trade({ accountName: "own", direccion: "Long", quantity: 1, rol: "prop" });
    const other = trade({ accountName: "other", direccion: "Long", quantity: 1, rol: "prop", pcId: "other-pc" });
    const batch = emparejarBrokerYProps([broker, own, other])[0];
    expect(batch.estado).toBe("ready");
    expect(batch.props.map((p) => p.accountName)).toEqual(["own"]);
    expect(contarPropsDelBroker([broker, own, other], broker)).toBe(1);
  });

  it("separates two complete physical blocks with overlapping times and different broker subaccounts", () => {
    const first = trade({ accountName: "broker-a", direccion: "Short", quantity: 1, rol: "broker" });
    const second = trade({ ...first, accountName: "broker-b", pcId: "other-pc" });
    const propA = trade({ accountName: "prop-a", direccion: "Long", quantity: 1, rol: "prop" });
    const propB = trade({ ...propA, accountName: "prop-b", cuentaId: "prop-b", pcId: "other-pc" });
    expect(emparejarBrokerYProps([first, second, propA, propB]).map((batch) => ({
      estado: batch.estado, props: batch.props.map((p) => p.accountName),
    }))).toEqual([{ estado: "ready", props: ["prop-a"] }, { estado: "ready", props: ["prop-b"] }]);
  });

  it("does not infer physical origin from the accounting destination or from two missing origins", () => {
    const broker = trade({ accountName: "broker", direccion: "Short", quantity: 1, rol: "broker", pcId: null });
    const prop = trade({ accountName: "prop", direccion: "Long", quantity: 1, rol: "prop", pcId: null });
    expect(emparejarBrokerYProps([broker, prop])[0].estado).toBe("conflict");
  });

  it("does not commit a partial group when a compatible prop has unresolved origin", () => {
    const broker = trade({ accountName: "broker", direccion: "Short", quantity: 1, rol: "broker" });
    const own = trade({ accountName: "own", direccion: "Long", quantity: 1, rol: "prop" });
    const unresolved = trade({ ...own, accountName: "unresolved", cuentaId: "unresolved", pcId: null });
    expect(emparejarBrokerYProps([broker, own, unresolved])[0].estado).toBe("conflict");
  });

  it("keeps a broker-only trade unmatched for explicit uncovered or artificial coverage confirmation", () => {
    const broker = trade({ accountName: "broker", direccion: "Short", quantity: 1, rol: "broker" });
    expect(emparejarBrokerYProps([broker])[0].estado).toBe("unmatched");
  });
  it("links five prop legs with their opposite broker hedge without user assignment", () => {
    const props = Array.from({ length: 5 }, (_, index) => trade({
      accountName: `TFY${index + 35}`,
      direccion: "Long",
      quantity: 1,
      rol: "prop",
    }));
    const broker = trade({
      accountName: "Broker principal",
      direccion: "Short",
      quantity: 1,
      resultado: 500,
      rol: "broker",
    });

    const [batch] = emparejarBrokerYProps([...props, broker]);

    expect(batch.estado).toBe("ready");
    expect(batch.props).toHaveLength(5);
    expect(batch.props.every((prop) => prop.resultadoBrokerRepartidoEnCentavos === 10_000)).toBe(true);
    expect(batch.diferenciaRedondeoEnCentavos).toBe(0);
  });

  it("conserva el total esperado mientras algunas replicas siguen cerrando", () => {
    const broker = trade({
      accountName: "Broker principal",
      direccion: "Short",
      quantity: 1,
      resultado: 500,
      rol: "broker",
    });
    const firstClosed = trade({
      accountName: "LUCID-1",
      direccion: "Long",
      quantity: 3,
      rol: "prop",
    });
    const remaining = Array.from({ length: 4 }, (_, index) => trade({
      accountName: `LUCID-${index + 2}`,
      direccion: "Long",
      quantity: 3,
      rol: "prop",
      estado: "settling",
    }));

    expect(contarPropsDelBroker([broker, firstClosed, ...remaining], broker)).toBe(5);
    expect(emparejarBrokerYProps([broker, firstClosed, ...remaining])[0].props).toHaveLength(1);
  });

  it("no bloquea el lote por una cuenta de otro instrumento", () => {
    const broker = trade({
      accountName: "Broker principal",
      direccion: "Short",
      quantity: 1,
      resultado: 500,
      rol: "broker",
    });
    const expected = trade({
      accountName: "LUCID-1",
      direccion: "Long",
      quantity: 3,
      rol: "prop",
    });
    const unrelated = trade({
      accountName: "LUCID-CL",
      direccion: "Long",
      instrumentos: ["CL DEC26"],
      quantity: 3,
      rol: "prop",
      estado: "settling",
    });

    expect(contarPropsDelBroker([broker, expected, unrelated], broker)).toBe(1);
  });

  it("uses the same two-decimal rounding as Sheets", () => {
    const props = Array.from({ length: 3 }, (_, index) => trade({
      accountName: `LUCID${index + 23}`,
      direccion: "Long",
      quantity: 1,
      rol: "prop",
    }));
    const broker = trade({
      accountName: "Broker principal",
      direccion: "Short",
      quantity: 3,
      resultado: -322.28,
      rol: "broker",
    });

    const [batch] = emparejarBrokerYProps([...props, broker]);

    expect(batch.props.map((prop) => prop.resultadoBrokerRepartidoEnCentavos)).toEqual([-10_743, -10_743, -10_743]);
    expect(batch.diferenciaRedondeoEnCentavos).toBe(-1);
  });

  it("detects when the same broker account is assigned to simultaneous cycles", () => {
    const first = trade({ accountName: "Broker principal", direccion: "Short", quantity: 2, rol: "broker", estado: "open" });
    const second = trade({ accountName: "Broker principal", direccion: "Short", quantity: 3, rol: "broker", estado: "settling", eventoAperturaId: 99 });
    expect(conflictosDeCuentaBroker([first, second])).toEqual(["Ninja Mauri\u0000Broker principal"]);
  });

  it("does not require broker and replicated prop quantities to be equal", () => {
    const props = Array.from({ length: 5 }, (_, index) => trade({
      accountName: `TFY${index + 40}`,
      direccion: "Long",
      quantity: 3,
      rol: "prop",
    }));
    const broker = trade({
      accountName: "Broker principal",
      direccion: "Short",
      quantity: 1,
      resultado: 720.64,
      rol: "broker",
    });

    expect(emparejarBrokerYProps([...props, broker])[0]).toMatchObject({
      resultadoBrokerEnCentavos: 72_064,
      repartidoEnCentavos: 72_065,
      props: Array.from({ length: 5 }, () => expect.objectContaining({
        resultadoBrokerRepartidoEnCentavos: 14_413,
      })),
      diferenciaRedondeoEnCentavos: 1,
      estado: "ready",
    });
  });

  it("preserves unregistered prop legs so the batch cannot close with only a subset", () => {
    const props = Array.from({ length: 5 }, (_, index) => trade({
      cuentaId: index < 2 ? `cuenta-${index}` : null,
      accountName: `TFY${index + 50}`,
      direccion: "Long",
      quantity: 3,
      rol: "prop",
    }));
    const broker = trade({
      accountName: "Broker principal",
      direccion: "Short",
      quantity: 1,
      resultado: 699.26,
      rol: "broker",
    });

    const [batch] = emparejarBrokerYProps([...props, broker]);

    expect(batch.estado).toBe("ready");
    expect(batch.props).toHaveLength(5);
    expect(batch.props.filter((prop) => prop.cuentaId === null)).toHaveLength(3);
    expect(batch.props.map((prop) => prop.resultadoBrokerRepartidoEnCentavos))
      .toEqual([13_985, 13_985, 13_985, 13_985, 13_985]);
    expect(batch.diferenciaRedondeoEnCentavos).toBe(-1);
  });

  it("matches NQ prop legs with an MNQ broker hedge for the same contract", () => {
    const props = Array.from({ length: 5 }, (_, index) => trade({
      accountName: `TDFY${index + 1}`,
      direccion: "Long",
      instrumentos: ["NQ DEC26"],
      abiertoAt: "2026-09-08T14:00:08.000Z",
      quantity: 2,
      rol: "prop",
    }));
    const broker = trade({
      accountName: "2018194",
      direccion: "Short",
      instrumentos: ["MNQ DEC26"],
      quantity: 5,
      rol: "broker",
    });

    expect(contarPropsDelBroker([...props, broker], broker)).toBe(5);
    expect(emparejarBrokerYProps([...props, broker])[0]).toMatchObject({
      props: expect.arrayContaining(props.map((prop) => expect.objectContaining({
        accountName: prop.accountName,
      }))),
      estado: "ready",
    });
  });

  it("counts the same logical prop account only once when two connectors report it", () => {
    const primary = trade({
      cuentaId: "franco-lucid",
      accountName: "LFF05091986490004",
      connectionName: "Franco",
      direccion: "Long",
      eventoAperturaId: 865083,
      quantity: 1,
      rol: "prop",
    });
    const duplicate = trade({
      ...primary,
      connectionName: "Franco identidad",
      eventoAperturaId: 865084,
    });
    const broker = trade({
      accountName: "2196146",
      direccion: "Short",
      eventoAperturaId: 865082,
      quantity: 1,
      resultado: -125.74,
      rol: "broker",
    });

    expect(contarPropsDelBroker([primary, duplicate, broker], broker)).toBe(1);
    expect(emparejarBrokerYProps([primary, duplicate, broker])[0]).toMatchObject({
      resultadoBrokerEnCentavos: -12_574,
      repartidoEnCentavos: -12_574,
      props: [expect.objectContaining({
        cuentaId: "franco-lucid",
        resultadoBrokerRepartidoEnCentavos: -12_574,
      })],
      diferenciaRedondeoEnCentavos: 0,
      estado: "ready",
    });
  });

  it("does not match NQ and MNQ when the contract differs", () => {
    const prop = trade({
      accountName: "LUCID1",
      direccion: "Long",
      instrumentos: ["NQ DEC26"],
      quantity: 1,
      rol: "prop",
    });
    const broker = trade({
      accountName: "Broker principal",
      direccion: "Short",
      instrumentos: ["MNQ MAR27"],
      quantity: 1,
      rol: "broker",
    });

    expect(emparejarBrokerYProps([prop, broker])[0]).toMatchObject({
      props: [],
      estado: "unmatched",
    });
  });

  it("matches a delayed replica when both sides settle together", () => {
    const prop = trade({
      accountName: "LUCID1",
      direccion: "Long",
      instrumentos: ["NQ DEC26"],
      abiertoAt: "2026-09-08T14:00:51.000Z",
      planoAt: "2026-09-08T14:03:24.000Z",
      asentadoAt: "2026-09-08T14:03:34.982Z",
      quantity: 1,
      rol: "prop",
    });
    const broker = trade({
      accountName: "Broker principal",
      direccion: "Short",
      instrumentos: ["MNQ DEC26"],
      abiertoAt: "2026-09-08T14:00:01.000Z",
      asentadoAt: "2026-09-08T14:03:34.625Z",
      planoAt: "2026-09-08T14:03:24.000Z",
      quantity: 1,
      rol: "broker",
    });

    expect(contarPropsDelBroker([prop, broker], broker)).toBe(1);
    expect(emparejarBrokerYProps([prop, broker])[0]).toMatchObject({
      props: [expect.objectContaining({ accountName: "LUCID1" })],
      estado: "ready",
    });
  });

  it("matches Lucid replicas that MIMICAL opens fifteen seconds after the broker", () => {
    const props = Array.from({ length: 5 }, (_, index) => trade({
      accountName: `LFE0509137232005${index + 1}`,
      cuentaId: `david-${index + 1}`,
      direccion: "Long",
      instrumentos: ["NQ DEC26"],
      abiertoAt: "2026-11-13T16:16:44.100Z",
      planoAt: "2026-11-13T16:18:00.000Z",
      asentadoAt: "2026-11-13T16:18:10.000Z",
      quantity: 1,
      rol: "prop",
    }));
    const broker = trade({
      accountName: "2149906",
      direccion: "Short",
      instrumentos: ["MNQ DEC26"],
      abiertoAt: "2026-11-13T16:16:28.656Z",
      planoAt: "2026-11-13T16:18:00.000Z",
      asentadoAt: "2026-11-13T16:18:10.000Z",
      quantity: 1,
      rol: "broker",
    });

    expect(contarPropsDelBroker([...props, broker], broker)).toBe(5);
    expect(emparejarBrokerYProps([...props, broker])[0]).toMatchObject({
      props: expect.arrayContaining(props.map((prop) => expect.objectContaining({ cuentaId: prop.cuentaId }))),
      estado: "ready",
    });
  });

  it("does not match operations whose openings and settlements are both unrelated", () => {
    const prop = trade({
      accountName: "LUCID1",
      direccion: "Long",
      instrumentos: ["NQ DEC26"],
      abiertoAt: "2026-09-08T14:00:25.000Z",
      asentadoAt: "2026-09-08T14:00:31.000Z",
      quantity: 1,
      rol: "prop",
    });
    const broker = trade({
      accountName: "Broker principal",
      direccion: "Short",
      instrumentos: ["MNQ DEC26"],
      quantity: 1,
      rol: "broker",
    });

    expect(emparejarBrokerYProps([prop, broker])[0]).toMatchObject({
      props: [],
      estado: "unmatched",
    });
  });

  it("never assigns a prop to the first of two competing broker trades", () => {
    const first = trade({ accountName: "broker-a", rol: "broker", direccion: "Short", quantity: 1 });
    const second = trade({ ...first, accountName: "broker-b", eventoAperturaId: 2 });
    const prop = trade({ accountName: "prop", rol: "prop", direccion: "Long", quantity: 1 });
    expect(emparejarBrokerYProps([first, second, prop]).map((batch) => batch.estado))
      .toEqual(["conflict", "conflict"]);
  });

  it("does not match positions that never overlapped despite close opening times", () => {
    const broker = trade({ accountName: "broker", rol: "broker", direccion: "Short", quantity: 1,
      planoAt: "2026-09-08T14:00:02.000Z" });
    const prop = trade({ accountName: "prop", rol: "prop", direccion: "Long", quantity: 1,
      abiertoAt: "2026-09-08T14:00:05.000Z" });
    expect(emparejarBrokerYProps([broker, prop])[0].estado).toBe("unmatched");
  });

  it("does not infer equivalences for other micro and mini instruments", () => {
    const prop = trade({
      accountName: "LUCID1",
      direccion: "Long",
      instrumentos: ["ES DEC26"],
      quantity: 1,
      rol: "prop",
    });
    const broker = trade({
      accountName: "Broker principal",
      direccion: "Short",
      instrumentos: ["MES DEC26"],
      quantity: 1,
      rol: "broker",
    });

    expect(emparejarBrokerYProps([prop, broker])[0]).toMatchObject({
      props: [],
      estado: "unmatched",
    });
  });
});
