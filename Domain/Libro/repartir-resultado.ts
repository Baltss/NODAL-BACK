export type ResultadoDeCuenta = {
  cuentaId: string;
  montoEnCentavos: number;
};

export type LineaDelLibro = Readonly<{ cuenta: string; centavos: number }>;

/** Reparte en partes iguales entre las cuentas (sin repetir). Suma exacto: el redondeo queda en la primera. */
export function repartirExacto(totalCentavos: number, cuentas: readonly string[]): LineaDelLibro[] {
  const ordenadas = [...new Set(cuentas)].sort();
  const parte = redondearComoPlanilla(totalCentavos / Math.max(ordenadas.length, 1));
  return ordenadas.map((cuenta, i) => ({ cuenta, centavos: i === 0 ? totalCentavos - parte * (ordenadas.length - 1) : parte }));
}

export type AsientoBroker =
  | { destino: "NETO_BROKER_POSITIVE"; magnitudEnCentavos: number }
  | { destino: "NETO_BROKER_NEGATIVE"; magnitudEnCentavos: number }
  | { destino: "NONE"; magnitudEnCentavos: 0 };

export type RepartoIgual = {
  cuentaId: string;
  montoEnCentavos: number;
  rol: "leader" | "replica";
};

export type RepartoPersonalizado = RepartoIgual;

export function redondearComoPlanilla(value: number): number {
  if (!Number.isFinite(value)) {
    throw new Error("El importe a redondear debe ser un número válido.");
  }
  return Math.sign(value) * Math.round(Math.abs(value));
}

function exigirCentavosEnteros(value: number, fieldName: string): void {
  if (!Number.isSafeInteger(value)) {
    throw new Error(`${fieldName} debe expresarse en centavos enteros.`);
  }
}

export function sumarResultados(resultados: ResultadoDeCuenta[]): number {
  return resultados.reduce((sum, resultado) => {
    exigirCentavosEnteros(resultado.montoEnCentavos, "El resultado por cuenta");
    return sum + resultado.montoEnCentavos;
  }, 0);
}

export function validarTotalDelReparto(
  totalEnCentavos: number,
  resultados: ResultadoDeCuenta[],
): { esValido: boolean; diferenciaEnCentavos: number } {
  exigirCentavosEnteros(totalEnCentavos, "El resultado total");

  const repartidoEnCentavos = sumarResultados(resultados);

  return {
    esValido: repartidoEnCentavos === totalEnCentavos,
    diferenciaEnCentavos: repartidoEnCentavos - totalEnCentavos,
  };
}

export function leerMontoEnCentavos(value: string): number {
  const normalized = value.trim().replace(",", ".");
  if (!/^-?\d+(?:\.\d{1,2})?$/.test(normalized)) {
    throw new Error("Cada resultado debe tener hasta dos decimales.");
  }
  const negative = normalized.startsWith("-");
  const unsigned = negative ? normalized.slice(1) : normalized;
  const [whole, fraction = ""] = unsigned.split(".");
  const cents = Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
  const signedCents = negative ? -cents : cents;
  exigirCentavosEnteros(signedCents, "El resultado por cuenta");
  return signedCents;
}

export function validarRepartoPersonalizado(
  totalEnCentavos: number,
  repartos: RepartoPersonalizado[],
): void {
  if (repartos.length === 0) {
    throw new Error("Debe existir al menos una cuenta participante.");
  }
  if (new Set(repartos.map((entry) => entry.cuentaId)).size !== repartos.length) {
    throw new Error("Una cuenta no puede participar más de una vez.");
  }
  if (repartos.filter((entry) => entry.rol === "leader").length !== 1) {
    throw new Error("La distribución debe conservar una única cuenta líder.");
  }
  const validation = validarTotalDelReparto(totalEnCentavos, repartos);
  if (!validation.esValido) {
    throw new Error(
      `La distribución difiere del resultado total en ${validation.diferenciaEnCentavos} centavos.`,
    );
  }
}

export function repartirEnPartesIguales(
  totalEnCentavos: number,
  liderId: string,
  replicaIds: string[],
): RepartoIgual[] {
  exigirCentavosEnteros(totalEnCentavos, "El resultado total");

  if (!liderId) {
    throw new Error("Debe elegirse una cuenta líder.");
  }

  const participantIds = [liderId, ...replicaIds];

  if (new Set(participantIds).size !== participantIds.length) {
    throw new Error("Una cuenta no puede participar más de una vez.");
  }

  // La planilla divide el total y redondea cada cuenta a dos decimales.
  const montoEnCentavos = redondearComoPlanilla(totalEnCentavos / participantIds.length);

  return participantIds.map((cuentaId, index) => ({
    cuentaId,
    montoEnCentavos,
    rol: index === 0 ? "leader" : "replica",
  }));
}

export function aAsientoBroker(resultInCents: number): AsientoBroker {
  exigirCentavosEnteros(resultInCents, "El resultado");

  if (resultInCents > 0) {
    return {
      destino: "NETO_BROKER_POSITIVE",
      magnitudEnCentavos: resultInCents,
    };
  }

  if (resultInCents < 0) {
    return {
      destino: "NETO_BROKER_NEGATIVE",
      magnitudEnCentavos: Math.abs(resultInCents),
    };
  }

  return { destino: "NONE", magnitudEnCentavos: 0 };
}
