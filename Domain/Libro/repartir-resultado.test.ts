import { describe, expect, it } from "vitest";

import {
  repartirEnPartesIguales,
  leerMontoEnCentavos,
  aAsientoBroker,
  validarRepartoPersonalizado,
  validarTotalDelReparto,
} from "./repartir-resultado";

describe("distribucion del resultado de Control Diario", () => {
  it("acepta una distribucion que coincide exactamente con el total", () => {
    const resultado = validarTotalDelReparto(50_000, [
      { cuentaId: "FFF_1", montoEnCentavos: 10_000 },
      { cuentaId: "FFF_4", montoEnCentavos: 10_000 },
      { cuentaId: "FFF_5", montoEnCentavos: 10_000 },
      { cuentaId: "FFF_6", montoEnCentavos: 10_000 },
      { cuentaId: "FFF_7", montoEnCentavos: 10_000 },
    ]);

    expect(resultado).toEqual({ esValido: true, diferenciaEnCentavos: 0 });
  });

  it("rechaza una correccion individual que excede el total", () => {
    const resultado = validarTotalDelReparto(50_000, [
      { cuentaId: "FFF_1", montoEnCentavos: 10_000 },
      { cuentaId: "FFF_4", montoEnCentavos: 10_000 },
      { cuentaId: "FFF_5", montoEnCentavos: 10_000 },
      { cuentaId: "FFF_6", montoEnCentavos: 10_000 },
      { cuentaId: "FFF_7", montoEnCentavos: 11_000 },
    ]);

    expect(resultado).toEqual({ esValido: false, diferenciaEnCentavos: 1_000 });
  });

  it("acepta resultados negativos cuando la suma coincide", () => {
    const resultado = validarTotalDelReparto(-50_000, [
      { cuentaId: "LUCID_1", montoEnCentavos: -12_500 },
      { cuentaId: "LUCID_4", montoEnCentavos: -12_500 },
      { cuentaId: "LUCID_7", montoEnCentavos: -12_500 },
      { cuentaId: "LUCID_8", montoEnCentavos: -12_500 },
    ]);

    expect(resultado).toEqual({ esValido: true, diferenciaEnCentavos: 0 });
  });
});

describe("distribución excepcional", () => {
  it("acepta importes distintos cuando la suma coincide exactamente", () => {
    expect(() => validarRepartoPersonalizado(50_000, [
      { cuentaId: "leader", montoEnCentavos: 12_000, rol: "leader" },
      { cuentaId: "replica-1", montoEnCentavos: 10_000, rol: "replica" },
      { cuentaId: "replica-2", montoEnCentavos: 10_000, rol: "replica" },
      { cuentaId: "replica-3", montoEnCentavos: 10_000, rol: "replica" },
      { cuentaId: "replica-4", montoEnCentavos: 8_000, rol: "replica" },
    ])).not.toThrow();
  });

  it("bloquea una diferencia de un centavo", () => {
    expect(() => validarRepartoPersonalizado(50_000, [
      { cuentaId: "leader", montoEnCentavos: 25_000, rol: "leader" },
      { cuentaId: "replica", montoEnCentavos: 25_001, rol: "replica" },
    ])).toThrow("1 centavos");
  });

  it("interpreta resultados positivos y negativos con dos decimales", () => {
    expect(leerMontoEnCentavos("120,25")).toBe(12_025);
    expect(leerMontoEnCentavos("-20.05")).toBe(-2_005);
  });
});

describe("destino del resultado broker", () => {
  it("guarda una perdida como magnitud positiva en NETO BROKER negativo", () => {
    expect(aAsientoBroker(-12_500)).toEqual({
      destino: "NETO_BROKER_NEGATIVE",
      magnitudEnCentavos: 12_500,
    });
  });

  it("guarda una ganancia en NETO BROKER positivo", () => {
    expect(aAsientoBroker(12_500)).toEqual({
      destino: "NETO_BROKER_POSITIVE",
      magnitudEnCentavos: 12_500,
    });
  });
});

describe("reparto automático exacto", () => {
  it("distribuye entre líder y réplicas no consecutivas", () => {
    expect(
      repartirEnPartesIguales(50_000, "FFF_1", ["FFF_4", "FFF_7", "FFF_8"]),
    ).toEqual([
      { cuentaId: "FFF_1", montoEnCentavos: 12_500, rol: "leader" },
      { cuentaId: "FFF_4", montoEnCentavos: 12_500, rol: "replica" },
      { cuentaId: "FFF_7", montoEnCentavos: 12_500, rol: "replica" },
      { cuentaId: "FFF_8", montoEnCentavos: 12_500, rol: "replica" },
    ]);
  });

  it("conserva el signo negativo del resultado económico", () => {
    expect(repartirEnPartesIguales(-50_000, "LUCID_1", ["LUCID_4"])).toEqual([
      { cuentaId: "LUCID_1", montoEnCentavos: -25_000, rol: "leader" },
      { cuentaId: "LUCID_4", montoEnCentavos: -25_000, rol: "replica" },
    ]);
  });

  it("redondea cada cuenta a dos decimales como la planilla", () => {
    expect(repartirEnPartesIguales(-32_228, "FFF_1", ["FFF_4", "FFF_7"])).toEqual([
      { cuentaId: "FFF_1", montoEnCentavos: -10_743, rol: "leader" },
      { cuentaId: "FFF_4", montoEnCentavos: -10_743, rol: "replica" },
      { cuentaId: "FFF_7", montoEnCentavos: -10_743, rol: "replica" },
    ]);
  });

  it("impide repetir la líder dentro de las réplicas", () => {
    expect(() => repartirEnPartesIguales(50_000, "FFF_1", ["FFF_1"])).toThrow(
      "Una cuenta no puede participar más de una vez.",
    );
  });
});
