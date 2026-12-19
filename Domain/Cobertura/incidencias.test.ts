import { describe, expect, it } from "vitest";

import { MOTIVOS_DE_BLOQUEO } from "./controles-antes-del-libro";
import { codigoDeBloqueo, incidenciasDelMovimiento } from "./incidencias";

const base = { repartoPendiente: false, motivoBloqueo: null, diferenciaCentavos: null, sinCobertura: false, estadoSesion: "closed" };

describe("movement incidents", () => {
  it("reads every blocking reason back, including the ones with counts", () => {
    for (const [code, text] of Object.entries(MOTIVOS_DE_BLOQUEO)) expect(codigoDeBloqueo(text)).toBe(code);
    expect(codigoDeBloqueo("Falta confirmar el cierre de 2 cuentas prop.")).toBe("members_unsettled");
    expect(codigoDeBloqueo("No se pudo vincular 1 de las 5 cuentas prop. Revisá su registro.")).toBe("members_missing");
    expect(codigoDeBloqueo("Algo nuevo")).toBeNull();
  });

  it("offers to justify a balance gap, saying which way the money went", () => {
    const [gap] = incidenciasDelMovimiento({ ...base, diferenciaCentavos: -206000, motivoBloqueo: MOTIVOS_DE_BLOQUEO.broker_result_conflict });
    expect(gap.soluciones).toEqual(["justify", "result"]);
    expect(gap.porQue).toContain("salieron del broker");
    expect(incidenciasDelMovimiento({ ...base, diferenciaCentavos: -206000, motivoBloqueo: MOTIVOS_DE_BLOQUEO.broker_result_conflict })).toHaveLength(1);
  });

  it("gives every known blocking reason at least one way out", () => {
    for (const text of Object.values(MOTIVOS_DE_BLOQUEO)) for (const diferenciaCentavos of [null, 100]) {
      const incidents = incidenciasDelMovimiento({ ...base, motivoBloqueo: text, diferenciaCentavos });
      expect(incidents.length).toBeGreaterThan(0);
      expect(incidents.every((incident) => incident.soluciones.length > 0)).toBe(true);
    }
  });

  it("asks for accounts on an uncovered or pending movement with no known reason", () => {
    expect(incidenciasDelMovimiento({ ...base, sinCobertura: true }).map((i) => i.soluciones)).toEqual([["accounts", "broker"]]);
    expect(incidenciasDelMovimiento({ ...base, repartoPendiente: true, motivoBloqueo: "Algo nuevo" })).toHaveLength(1);
  });

  it("offers to close a trade NinjaTrader left open", () => {
    expect(incidenciasDelMovimiento({ ...base, estadoSesion: "open" }).flatMap((i) => i.soluciones)).toEqual(["close_trade"]);
  });

  it("has nothing to report on a clean movement", () => {
    expect(incidenciasDelMovimiento(base)).toEqual([]);
  });

  it("treats a justified gap (0) as settled and only asks for what is still missing", () => {
    // Baltazar's #69 after justifying the 2060 withdrawal: still pending accounts.
    const incidents = incidenciasDelMovimiento({ ...base, repartoPendiente: true, diferenciaCentavos: 0, motivoBloqueo: MOTIVOS_DE_BLOQUEO.broker_result_conflict });
    expect(incidents.map((i) => i.soluciones)).toEqual([["accounts", "broker"]]);
  });

  it("does not second-guess a clean trade with a computed gap", () => {
    expect(incidenciasDelMovimiento({ ...base, diferenciaCentavos: -239300 })).toEqual([]);
    expect(incidenciasDelMovimiento({ ...base, diferenciaCentavos: -239300, motivoProblemaSincronizacion: "Diferencia anterior" })).toHaveLength(1);
  });
});
