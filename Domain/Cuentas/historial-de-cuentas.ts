import type { CambioDeCuenta, CuentaNueva, CuentaSeguida } from "./detectar-quemas-y-pases";
import { detectarCambiosDeCuentas, observarCuentaSeguida, empezarASeguirCuenta } from "./detectar-quemas-y-pases";

export type VidaDeCuenta = Readonly<{
  connectionName: string;
  vidaId: string;
  estado: "active" | "burned" | "missing";
  seguidas: CuentaSeguida;
}>;

export type HistorialDeCuentas = Readonly<{ lives: readonly VidaDeCuenta[] }>;
export type ObservacionDeCuentas = Readonly<CuentaNueva & {
  estadoSaldo: "verified" | "conflict" | "missing";
  connectionName: string;
}>;
export type CambioParaGuardar = CambioDeCuenta & Readonly<{
  connectionName: string;
  vidaOrigenId: string | null;
  vidaDestinoId: string | null;
}>;

export function actualizarHistorialDeCuentas(args: Readonly<{
  fechaHabil: string;
  nombresConectados: readonly string[];
  crearVidaId: () => string;
  observaciones: readonly ObservacionDeCuentas[];
  situacion: HistorialDeCuentas;
}>): Readonly<{ changes: readonly CambioParaGuardar[]; situacion: HistorialDeCuentas }> {
  let lives = [...args.situacion.lives];
  const changes: CambioParaGuardar[] = [];

  for (const connectionName of [...new Set(args.nombresConectados)].sort()) {
    const observaciones = args.observaciones.filter((item) => item.connectionName === connectionName);
    const observationByName = new Map(observaciones.map((item) => [item.nombreCuentaExterno, item]));
    const connectionLives = lives.filter((life) => life.connectionName === connectionName);
    const newlyMissing = new Set<string>();

    lives = lives.map((life) => {
      if (life.connectionName !== connectionName) return life;
      const observation = observationByName.get(life.seguidas.nombreCuentaExterno);
      if (life.estado === "burned") {
        // Una quema confirmada termina esa vida. Una lectura posterior de Ninja
        // no puede revivirla; sólo un reset explícito puede crear una vida nueva.
        return life;
      }
      if (life.estado !== "active") return life;
      if (!observation) {
        newlyMissing.add(life.vidaId);
        return { ...life, estado: "missing" as const };
      }
      // Una lectura en 0 (Ninja arrancando, cuenta todavía sin cargar) no es un saldo.
      if (observation.estadoSaldo !== "verified" || observation.saldoEnCentavos <= 0) return life;
      // La cuenta puede registrarse en NODAL después de que Ninja ya haya
      // empezado a observarla. Incorporamos su perfil inmutable sin reiniciar
      // la vida; el próximo cálculo EOD aplicará la regla de esa cuenta.
      const trackedWithRule = observation.reglaDeRiesgo
        ? { ...life.seguidas, reglaDeRiesgo: observation.reglaDeRiesgo }
        : life.seguidas;
      // Una lectura de saldo nunca quema una cuenta por sí sola: solo un trade cerrado
      // que tocó el piso y cerró en el piso o debajo.
      const seguidas = observarCuentaSeguida(trackedWithRule, observation.saldoEnCentavos, args.fechaHabil);
      return { ...life, seguidas };
    });

    const activeNames = new Set(lives.filter((life) =>
      life.connectionName === connectionName && life.estado !== "missing",
    ).map((life) => life.seguidas.nombreCuentaExterno));
    const appeared = observaciones.filter((item) => item.estadoSaldo === "verified" && !activeNames.has(item.nombreCuentaExterno));
    const missingLives = lives.filter((life) => life.connectionName === connectionName && life.estado === "missing");
    const candidates = appeared.length ? missingLives : missingLives.filter((life) => newlyMissing.has(life.vidaId));
    const detected = detectarCambiosDeCuentas(candidates.map((life) => life.seguidas), appeared);

    for (const cambio of detected) {
      const fromLife = cambio.cuentaOrigen
        ? missingLives.find((life) => life.seguidas.nombreCuentaExterno === cambio.cuentaOrigen) ?? null
        : null;
      let vidaDestinoId: string | null = null;

      if (["burned", "evaluation_to_funded", "reset", "reset_after_burn", "funded_to_live_review"].includes(cambio.kind) && fromLife) {
        lives = lives.filter((life) => life.vidaId !== fromLife.vidaId);
      }
      if (cambio.cuentaDestino) {
        const observation = appeared.find((item) => item.nombreCuentaExterno === cambio.cuentaDestino);
        if (observation) {
          vidaDestinoId = args.crearVidaId();
          lives.push({ connectionName, vidaId: vidaDestinoId, estado: "active", seguidas: empezarASeguirCuenta(observation, args.fechaHabil) });
        }
      }
      changes.push({ ...cambio, connectionName, vidaOrigenId: fromLife?.vidaId ?? null, vidaDestinoId });
    }

    for (const observation of observaciones.filter((item) => item.estadoSaldo !== "verified" && !connectionLives.some((life) => life.seguidas.nombreCuentaExterno === item.nombreCuentaExterno))) {
      changes.push({
        automatico: false,
        connectionName,
        cuentaOrigen: null,
        vidaOrigenId: null,
        kind: "review_disappearance",
        motivo: "CashValue y NetLiquidation no ofrecen un saldo coincidente; NODAL no automatizó la cuenta.",
        cuentaDestino: observation.nombreCuentaExterno,
        vidaDestinoId: null,
      });
    }
  }

  return { changes, situacion: { lives } };
}
