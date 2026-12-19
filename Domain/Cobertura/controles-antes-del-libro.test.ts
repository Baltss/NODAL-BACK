import { describe, expect, it } from "vitest";

import { controlarAntesDelLibro, type MiembroControl } from "./controles-antes-del-libro";

const miembro = (cuentaId: string, resultadoBrokerRepartidoEnCentavos = 10_000): MiembroControl => ({
  cuentaId,
  resultadoBrokerRepartidoEnCentavos,
  empresaId: "company-1",
  periodoId: "period-1",
  fase: "Evaluacion",
});

describe("automatic accounting projection", () => {
  it("does not tell the user to register a prop whose close is still pending", () => {
    for (const estadoCobertura of ["ready", "unmatched"] as const) {
      expect(controlarAntesDelLibro({ estadoCobertura, saldoInicialBrokerEnCentavos: 1195900,
        saldoFinalBrokerEnCentavos: 1154360, resultadoBrokerEnCentavos: -41540,
        saldoInicialEsperadoEnCentavos: 1195900, miembros: [miembro("registered")],
        cantidadMiembrosTecnicos: 5, cantidadMiembrosSinAsentar: 1 })).toMatchObject({
        estado: "blocked", codigoMotivo: "members_unsettled", motivo: "Falta confirmar el cierre de 1 cuenta prop.",
      });
    }
  });
  it("retains the ambiguity guard even when one prop is still open", () => {
    expect(controlarAntesDelLibro({ estadoCobertura: "conflict", saldoInicialBrokerEnCentavos: 1195900,
      saldoFinalBrokerEnCentavos: 1154360, resultadoBrokerEnCentavos: -41540,
      saldoInicialEsperadoEnCentavos: 1195900, miembros: [], cantidadMiembrosTecnicos: 5,
      cantidadMiembrosSinAsentar: 1 })).toMatchObject({ estado: "blocked", codigoMotivo: "batch_conflict" });
  });
  it("continues an independently verified trade while leaving the earlier difference unresolved", () => {
    expect(controlarAntesDelLibro({estadoCobertura:"ready",saldoFinalBrokerEnCentavos:94900,
      saldoInicialBrokerEnCentavos:95000,resultadoBrokerEnCentavos:-100,resultadoBrokerVerificado:true,
      saldoInicialEsperadoEnCentavos:100000,miembros:[miembro("a",-100)],cantidadMiembrosTecnicos:1}))
      .toMatchObject({estado:"shadow_ready",motivo:null});
  });
  it("prepara cinco cuentas compatibles sin exigir líder ni grupo", () => {
    const resultado = controlarAntesDelLibro({
      estadoCobertura: "ready",
      saldoFinalBrokerEnCentavos: 5_050_000,
      saldoInicialBrokerEnCentavos: 5_000_000,
      resultadoBrokerEnCentavos: 50_000,
      saldoInicialEsperadoEnCentavos: 5_000_000,
      miembros: Array.from({ length: 5 }, (_, index) => miembro(`cuenta-${index}`)),
      cantidadMiembrosTecnicos: 5,
    });
    expect(resultado).toEqual({
      cantidadCuentas: 5,
      empresaId: "company-1",
      periodoId: "period-1",
      fase: "Evaluacion",
      motivo: null,
      codigoMotivo: null,
      estado: "shadow_ready",
    });
  });

  it("distingue una transferencia previa de otros bloqueos contables", () => {
    expect(controlarAntesDelLibro({
      estadoCobertura: "ready",
      saldoFinalBrokerEnCentavos: 329_653,
      saldoInicialBrokerEnCentavos: 340_727,
      resultadoBrokerEnCentavos: -11_074,
      saldoInicialEsperadoEnCentavos: 163_781,
      miembros: [miembro("account-1", -11_074)],
      cantidadMiembrosTecnicos: 1,
    })).toMatchObject({
      motivo: "El saldo inicial no coincide con el último saldo contable",
      codigoMotivo: "broker_balance_mismatch",
      estado: "blocked",
    });
  });

  it("bloquea la escritura si falta el depósito inicial", () => {
    expect(controlarAntesDelLibro({
      estadoCobertura: "ready",
      saldoFinalBrokerEnCentavos: 5_010_000,
      saldoInicialBrokerEnCentavos: 5_000_000,
      resultadoBrokerEnCentavos: 10_000,
      saldoInicialEsperadoEnCentavos: null,
      miembros: [miembro("account-1")],
      cantidadMiembrosTecnicos: 1,
    })).toMatchObject({ motivo: "Falta registrar el depósito inicial del broker", estado: "blocked" });
  });

  it("bloquea cuentas de distintas empresas en vez de inventar una distribución", () => {
    expect(controlarAntesDelLibro({
      estadoCobertura: "ready",
      saldoFinalBrokerEnCentavos: 5_020_000,
      saldoInicialBrokerEnCentavos: 5_000_000,
      resultadoBrokerEnCentavos: 20_000,
      saldoInicialEsperadoEnCentavos: 5_000_000,
      miembros: [miembro("account-1"), { ...miembro("account-2"), empresaId: "company-2" }],
      cantidadMiembrosTecnicos: 2,
    })).toMatchObject({ motivo: "Las cuentas pertenecen a empresas distintas", estado: "blocked" });
  });

  it("aplica el resultado de una subcuenta sobre el saldo broker agregado", () => {
    expect(controlarAntesDelLibro({
      estadoCobertura: "ready",
      alcanceSaldoBroker: "aggregate",
      saldoFinalBrokerEnCentavos: 5_486_822,
      saldoInicialBrokerEnCentavos: 5_698_618,
      resultadoBrokerEnCentavos: -211_796,
      saldoInicialEsperadoEnCentavos: 6_256_617,
      miembros: [miembro("account-1", -105_898), miembro("account-2", -105_898)],
      cantidadMiembrosTecnicos: 2,
    })).toMatchObject({ motivo: null, estado: "shadow_ready" });
  });

  it("sigue exigiendo que la subcuenta reconcilie su propio resultado", () => {
    expect(controlarAntesDelLibro({
      estadoCobertura: "ready",
      alcanceSaldoBroker: "aggregate",
      saldoFinalBrokerEnCentavos: 5_486_800,
      saldoInicialBrokerEnCentavos: 5_698_618,
      resultadoBrokerEnCentavos: -211_796,
      saldoInicialEsperadoEnCentavos: 6_256_617,
      miembros: [miembro("account-1", -105_898), miembro("account-2", -105_898)],
      cantidadMiembrosTecnicos: 2,
    })).toMatchObject({ motivo: "El resultado broker no coincide con sus saldos", estado: "blocked" });
  });

  it("espera las cuentas técnicas que todavía no fueron registradas", () => {
    expect(controlarAntesDelLibro({
      estadoCobertura: "ready",
      saldoFinalBrokerEnCentavos: 5_020_000,
      saldoInicialBrokerEnCentavos: 5_000_000,
      resultadoBrokerEnCentavos: 20_000,
      saldoInicialEsperadoEnCentavos: 5_000_000,
      miembros: [miembro("account-1"), miembro("account-2")],
      cantidadMiembrosTecnicos: 5,
    })).toMatchObject({
      cantidadCuentas: 2,
      motivo: "No se pudo vincular 3 de las 5 cuentas prop. Revisá su registro.",
      estado: "blocked",
    });
  });
});
