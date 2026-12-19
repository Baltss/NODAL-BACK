import { describe, expect, it } from "vitest";
import { actualizarHistorialDeCuentas, type ObservacionDeCuentas } from "./historial-de-cuentas";

let sequence = 0;
const id = () => `life-${++sequence}`;
function observacion(name: string, fase: ObservacionDeCuentas["fase"], saldo = 50_000): ObservacionDeCuentas {
  return { tamanoEnCentavos: 5_000_000, saldoEnCentavos: saldo * 100, estadoSaldo: "verified", codigoEmpresa: "LUCID", connectionName: "Lucid", nombreCuentaExterno: name, fase, producto: "Flex" };
}

describe("evolveNinjaTransitionState", () => {
  it("conserva estado entre inventarios y no repite alertas de una desaparición", () => {
    sequence = 0;
    const first = actualizarHistorialDeCuentas({ fechaHabil: "2026-08-24", nombresConectados: ["Lucid"], crearVidaId: id, observaciones: [observacion("LFE1", "Evaluation")], situacion: { lives: [] } });
    expect(first.changes[0].kind).toBe("new_account");
    const missing = actualizarHistorialDeCuentas({ fechaHabil: "2026-08-24", nombresConectados: ["Lucid"], crearVidaId: id, observaciones: [], situacion: first.situacion });
    expect(missing.changes[0].kind).toBe("review_disappearance");
    const repeated = actualizarHistorialDeCuentas({ fechaHabil: "2026-08-24", nombresConectados: ["Lucid"], crearVidaId: id, observaciones: [], situacion: missing.situacion });
    expect(repeated.changes).toHaveLength(0);
  });

  it("reutiliza una vida desaparecida cuando aparece su funded", () => {
    sequence = 0;
    let current = actualizarHistorialDeCuentas({ fechaHabil: "2026-08-24", nombresConectados: ["Lucid"], crearVidaId: id, observaciones: [observacion("LFE1", "Evaluation", 53_001)], situacion: { lives: [] } }).situacion;
    current = actualizarHistorialDeCuentas({ fechaHabil: "2026-08-24", nombresConectados: ["Lucid"], crearVidaId: id, observaciones: [], situacion: current }).situacion;
    const funded = actualizarHistorialDeCuentas({ fechaHabil: "2026-08-24", nombresConectados: ["Lucid"], crearVidaId: id, observaciones: [observacion("LFF1", "Funded")], situacion: current });
    expect(funded.changes).toMatchObject([{ kind: "evaluation_to_funded", automatico: true }]);
    expect(funded.situacion.lives).toMatchObject([{ estado: "active", seguidas: { nombreCuentaExterno: "LFF1" } }]);
  });

  it("una lectura de saldo bajo el piso no quema: solo lo hace un trade cerrado", () => {
    sequence = 0;
    const first = actualizarHistorialDeCuentas({ fechaHabil: "2026-09-11", nombresConectados: ["Tradeify"], crearVidaId: id, observaciones: [{ ...observacion("TDFY1", "Evaluation"), connectionName: "Tradeify" }], situacion: { lives: [] } });
    const below = actualizarHistorialDeCuentas({ fechaHabil: "2026-09-11", nombresConectados: ["Tradeify"], crearVidaId: id, observaciones: [{ ...observacion("TDFY1", "Evaluation", 47_747.72), connectionName: "Tradeify" }], situacion: first.situacion });

    expect(below.changes).toHaveLength(0);
    expect(below.situacion.lives).toMatchObject([{ estado: "active", seguidas: { saldoEnCentavos: 4_774_772 } }]);
  });

  it("ignora una lectura en 0 de Ninja al arrancar (Adrian 01/12)", () => {
    sequence = 0;
    const first = actualizarHistorialDeCuentas({ fechaHabil: "2026-12-01", nombresConectados: ["ADRI "], crearVidaId: id, observaciones: [{ ...observacion("LFE05094775890007", "Evaluation", 51_503), connectionName: "ADRI " }], situacion: { lives: [] } });
    const zero = actualizarHistorialDeCuentas({ fechaHabil: "2026-12-01", nombresConectados: ["ADRI "], crearVidaId: id, observaciones: [{ ...observacion("LFE05094775890007", "Evaluation", 0), connectionName: "ADRI " }], situacion: first.situacion });

    expect(zero.changes).toHaveLength(0);
    expect(zero.situacion.lives).toMatchObject([{ estado: "active", seguidas: { saldoEnCentavos: 5_150_300 } }]);
  });

  it("incorpora el perfil versionado cuando la cuenta se registra después", () => {
    sequence = 0;
    const first = actualizarHistorialDeCuentas({
      fechaHabil: "2026-11-10",
      nombresConectados: ["Lucid"],
      crearVidaId: id,
      observaciones: [observacion("LFE-LATE", "Evaluation")],
      situacion: { lives: [] },
    });
    const reglaDeRiesgo = {
      tipoDrawdown: "EOD" as const,
      saldoBloqueoPerdidaMaximaEnCentavos: 5_010_000,
      limitePerdidaMaximaEnCentavos: 200_000,
      version: "lucid-flex-50k-2026-11-10",
    };
    const linked = actualizarHistorialDeCuentas({
      fechaHabil: "2026-11-10",
      nombresConectados: ["Lucid"],
      crearVidaId: id,
      observaciones: [{ ...observacion("LFE-LATE", "Evaluation"), reglaDeRiesgo }],
      situacion: first.situacion,
    });
    expect(linked.situacion.lives[0].seguidas.reglaDeRiesgo).toEqual(reglaDeRiesgo);
    expect(linked.changes).toEqual([]);
  });

  it("no convierte el DLL diario de Lucid en una quema definitiva", () => {
    sequence = 0;
    const reglaDeRiesgo = {
      tipoDrawdown: "EOD" as const,
      saldoBloqueoPerdidaMaximaEnCentavos: 5_010_000,
      limitePerdidaMaximaEnCentavos: 200_000,
      version: "lucid-flex-50k-2026-11-10",
    };
    const first = actualizarHistorialDeCuentas({
      fechaHabil: "2026-11-10",
      nombresConectados: ["Lucid"],
      crearVidaId: id,
      observaciones: [{ ...observacion("LFE-DLL", "Evaluation"), reglaDeRiesgo }],
      situacion: { lives: [] },
    });
    const dailyLimit = actualizarHistorialDeCuentas({
      fechaHabil: "2026-11-10",
      nombresConectados: ["Lucid"],
      crearVidaId: id,
      observaciones: [{ ...observacion("LFE-DLL", "Evaluation", 48_800), reglaDeRiesgo }],
      situacion: first.situacion,
    });
    expect(dailyLimit.changes).toEqual([]);
    expect(dailyLimit.situacion.lives[0].estado).toBe("active");
    expect(dailyLimit.situacion.lives[0].seguidas.pisoQuemaEnCentavos).toBe(4_800_000);
  });

  it("mantiene irreversible una quema aunque Ninja vuelva a mostrar saldo superior", () => {
    sequence = 0;
    const first = actualizarHistorialDeCuentas({ fechaHabil: "2026-09-17", nombresConectados: ["Tradeify"], crearVidaId: id,
      observaciones: [{ ...observacion("FTDFYSLX1", "Funded"), codigoEmpresa: "TRADEFY", connectionName: "Tradeify", producto: "Select Flex" }], situacion: { lives: [] } });
    const raisedFloor = actualizarHistorialDeCuentas({ fechaHabil: "2026-09-17", nombresConectados: ["Tradeify"], crearVidaId: id,
      observaciones: [{ ...observacion("FTDFYSLX1", "Funded", 52_100), codigoEmpresa: "TRADEFY", connectionName: "Tradeify", producto: "Select Flex" }], situacion: first.situacion });
    const below = actualizarHistorialDeCuentas({ fechaHabil: "2026-09-17", nombresConectados: ["Tradeify"], crearVidaId: id,
      observaciones: [{ ...observacion("FTDFYSLX1", "Funded", 49_774.24), codigoEmpresa: "TRADEFY", connectionName: "Tradeify", producto: "Select Flex" }], situacion: raisedFloor.situacion });
    // La quema en sí la marca un trade cerrado, no una lectura de saldo.
    const burned = { situacion: { lives: below.situacion.lives.map((life) => ({ ...life, estado: "burned" as const })) } };
    const recovered = actualizarHistorialDeCuentas({ fechaHabil: "2026-09-17", nombresConectados: ["Tradeify"], crearVidaId: id,
      observaciones: [{ ...observacion("FTDFYSLX1", "Funded", 53_838.48), codigoEmpresa: "TRADEFY", connectionName: "Tradeify", producto: "Select Flex" }], situacion: burned.situacion });

    expect(recovered.changes).toEqual([]);
    expect(recovered.situacion.lives).toMatchObject([{
      estado: "burned",
      seguidas: { saldoEnCentavos: 4_977_424, nombreCuentaExterno: "FTDFYSLX1" },
    }]);
  });
});
