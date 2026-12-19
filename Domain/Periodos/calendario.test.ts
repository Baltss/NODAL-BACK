import { describe, expect, it } from "vitest";

import {
  mesContableEn,
  ajustarFechaAlPeriodo,
  viernesDeCorteDelMes,
  fechaPerteneceAlPeriodo,
  primerLunesDelMes,
  lunesDeAperturaDelMes,
  calendarioDelPeriodo,
} from "./calendario";

describe("calendario contable NODAL", () => {
  it("toma el primer lunes aunque sea feriado", () => {
    expect(primerLunesDelMes(2026, 9)).toBe("2026-10-05");
    expect(primerLunesDelMes(2026, 10)).toBe("2026-11-02");
  });

  it("elige el viernes alrededor del día 15 según la regla comercial", () => {
    // Lunes y martes cierran el viernes anterior.
    expect(viernesDeCorteDelMes(2027, 1)).toBe("2027-02-12");
    expect(viernesDeCorteDelMes(2026, 11)).toBe("2026-12-11");
    // Miércoles y jueves cierran el viernes siguiente.
    expect(viernesDeCorteDelMes(2026, 3)).toBe("2026-04-17");
    expect(viernesDeCorteDelMes(2026, 0)).toBe("2026-01-16");
    // Viernes cierra ese mismo día; sábado y domingo, el anterior.
    expect(viernesDeCorteDelMes(2027, 0)).toBe("2027-01-15");
    expect(viernesDeCorteDelMes(2026, 7)).toBe("2026-08-14");
    expect(viernesDeCorteDelMes(2026, 10)).toBe("2026-11-13");
    expect(lunesDeAperturaDelMes(2026, 10)).toBe("2026-11-16");
  });

  it("extiende excepcionalmente octubre durante todo noviembre", () => {
    expect(mesContableEn(new Date("2026-11-13T22:00:00Z"))).toBe("2026-10-01");
    expect(mesContableEn(new Date("2026-12-01T02:59:59Z"))).toBe("2026-10-01");
    expect(mesContableEn(new Date("2026-12-01T03:00:00Z"))).toBe("2026-12-01");
    expect(calendarioDelPeriodo("2026-10-01")).toEqual({
      inicioOperativo: "2026-10-19",
      cierreProgramadoAt: "2026-11-30T23:59:59-03:00",
    });
  });

  it("desde diciembre de 2026 cada período es su mes calendario", () => {
    expect(calendarioDelPeriodo("2026-12-01")).toEqual({
      inicioOperativo: "2026-12-01",
      cierreProgramadoAt: "2026-12-31T23:59:59-03:00",
    });
    expect(calendarioDelPeriodo("2027-02-01")).toEqual({
      inicioOperativo: "2027-02-01",
      cierreProgramadoAt: "2027-02-28T23:59:59-03:00",
    });
    expect(mesContableEn(new Date("2026-12-11T23:00:00Z"))).toBe("2026-12-01");
    expect(mesContableEn(new Date("2027-01-01T02:59:59Z"))).toBe("2026-12-01");
    expect(mesContableEn(new Date("2027-01-01T03:00:00Z"))).toBe("2027-01-01");
    expect(mesContableEn(new Date("2027-01-20T12:00:00Z"))).toBe("2027-01-01");
  });

  it("incluye los primeros días del mes siguiente en el período que está cerrando", () => {
    expect(fechaPerteneceAlPeriodo(
      "2026-11-30",
      "2026-10-19",
      "2026-11-30T23:59:59-03:00",
    )).toBe(true);
    expect(fechaPerteneceAlPeriodo(
      "2026-12-01",
      "2026-10-19",
      "2026-11-30T23:59:59-03:00",
    )).toBe(false);
    expect(fechaPerteneceAlPeriodo(
      "2026-12-11",
      "2026-11-16",
      "2026-12-11T19:00:00-03:00",
    )).toBe(true);
    expect(fechaPerteneceAlPeriodo(
      "2026-11-15",
      "2026-11-16",
      "2026-12-11T19:00:00-03:00",
    )).toBe(false);
  });

  it("propone una fecha válida cuando el período ya cambió pero todavía no comenzó a operar", () => {
    expect(ajustarFechaAlPeriodo(
      "2026-11-15",
      "2026-11-16",
      "2026-12-11T19:00:00-03:00",
    )).toBe("2026-11-16");
    expect(ajustarFechaAlPeriodo(
      "2026-11-20",
      "2026-11-16",
      "2026-12-11T19:00:00-03:00",
    )).toBe("2026-11-20");
    expect(ajustarFechaAlPeriodo(
      "2026-12-12",
      "2026-11-16",
      "2026-12-11T19:00:00-03:00",
    )).toBe("2026-12-11");
  });
});
