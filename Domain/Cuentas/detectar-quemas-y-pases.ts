export type Fase = "Evaluation" | "Funded" | "Live";

export type ReglaDeRiesgo = Readonly<{
  tipoDrawdown: "EOD";
  saldoBloqueoPerdidaMaximaEnCentavos: number;
  limitePerdidaMaximaEnCentavos: number;
  version: string;
}>;

export type CuentaSeguida = Readonly<{
  tamanoEnCentavos: number;
  saldoEnCentavos: number;
  pisoQuemaEnCentavos: number;
  codigoEmpresa: string;
  nombreCuentaExterno: string;
  maximoSaldoDiarioEnCentavos: number;
  ultimaFechaHabil: string;
  fase: Fase;
  producto: string | null;
  alcanzoObjetivo: boolean;
  reglaDeRiesgo?: ReglaDeRiesgo;
  /** Piso diario vigente en cada fecha hábil observada; las fechas pasadas no se pisan. */
  pisosDiarios?: Readonly<Record<string, number>>;
}>;

export type CuentaNueva = Readonly<{
  tamanoEnCentavos: number;
  saldoEnCentavos: number;
  codigoEmpresa: string;
  nombreCuentaExterno: string;
  fase: Fase;
  producto: string | null;
  reglaDeRiesgo?: ReglaDeRiesgo;
}>;

export type CambioDeCuenta = Readonly<{
  automatico: boolean;
  cuentaOrigen: string | null;
  kind:
    | "burned"
    | "evaluation_to_funded"
    | "funded_to_live_review"
    | "new_account"
    | "reset"
    | "reset_after_burn"
    | "review_disappearance";
  motivo: string;
  cuentaDestino: string | null;
}>;

const SALDO_INICIAL_EN_CENTAVOS = 5_000_000;
const PISO_INICIAL_EN_CENTAVOS = 4_800_000;
const OBJETIVO_EVALUACION_EN_CENTAVOS = 5_300_100;
const OBJETIVO_EVALUACION_FTMO_GROWTH_EN_CENTAVOS = 5_300_000;
const PISO_FUNDED_EN_CENTAVOS = 5_010_000;

const TRANSICIONES_DE_PRODUCTO_APROBADAS: Readonly<Record<string, readonly string[]>> = {
  TOPSTEP: ["Trading Combine→Express", "Express→"],
  TRADEFY: ["Select→Select Flex"],
  TPT: ["→PRO"],
};

function mismoPrograma(left: Pick<CuentaSeguida, "tamanoEnCentavos" | "codigoEmpresa" | "producto">, right: Pick<CuentaNueva, "tamanoEnCentavos" | "codigoEmpresa" | "producto">) {
  if (left.codigoEmpresa !== right.codigoEmpresa || left.tamanoEnCentavos !== right.tamanoEnCentavos) return false;
  if (left.producto === right.producto) return true;
  const transition = `${left.producto ?? ""}→${right.producto ?? ""}`;
  return TRANSICIONES_DE_PRODUCTO_APROBADAS[left.codigoEmpresa]?.includes(transition) ?? false;
}
function porNombreExterno<T extends { nombreCuentaExterno: string }>(left: T, right: T) {
  return left.nombreCuentaExterno.localeCompare(right.nombreCuentaExterno);
}

function disparadorFundedEnCentavos(codigoEmpresa: string) {
  return codigoEmpresa === "TOPSTEP" ? 5_200_000 : 5_210_000;
}

function esFtmoGrowth(cuenta: Pick<CuentaSeguida, "codigoEmpresa" | "producto">) {
  return cuenta.codigoEmpresa === "FTMO" && cuenta.producto === "Growth";
}

function esLucidFlex(cuenta: Pick<CuentaSeguida, "codigoEmpresa" | "producto">) {
  return cuenta.codigoEmpresa === "LUCID" && cuenta.producto === "Flex";
}

function pisoDiario(cuenta: Pick<CuentaSeguida, "tamanoEnCentavos" | "codigoEmpresa" | "producto" | "reglaDeRiesgo">, maximoSaldoDiarioEnCentavos: number) {
  const initialFloor = cuenta.reglaDeRiesgo
    ? cuenta.tamanoEnCentavos - cuenta.reglaDeRiesgo.limitePerdidaMaximaEnCentavos
    : PISO_INICIAL_EN_CENTAVOS;
  const lockedFloor = cuenta.reglaDeRiesgo?.saldoBloqueoPerdidaMaximaEnCentavos ?? PISO_FUNDED_EN_CENTAVOS;
  const trailingFloor = Math.max(initialFloor, maximoSaldoDiarioEnCentavos - (cuenta.reglaDeRiesgo?.limitePerdidaMaximaEnCentavos ?? 200_000));
  return esFtmoGrowth(cuenta)
    ? Math.min(SALDO_INICIAL_EN_CENTAVOS, trailingFloor)
    : esLucidFlex(cuenta)
      ? Math.min(lockedFloor, trailingFloor)
      : trailingFloor;
}

function objetivoEvaluacionEnCentavos(cuenta: Pick<CuentaSeguida, "codigoEmpresa" | "producto">) {
  return esFtmoGrowth(cuenta) ? OBJETIVO_EVALUACION_FTMO_GROWTH_EN_CENTAVOS : OBJETIVO_EVALUACION_EN_CENTAVOS;
}

export function empezarASeguirCuenta(cuenta: CuentaNueva, fechaHabil: string): CuentaSeguida {
  if (cuenta.tamanoEnCentavos !== SALDO_INICIAL_EN_CENTAVOS) {
    throw new Error("NODAL todavía no tiene una regla de riesgo aprobada para ese tamaño de cuenta.");
  }
  return {
    ...cuenta,
    pisoQuemaEnCentavos: cuenta.reglaDeRiesgo
      ? cuenta.tamanoEnCentavos - cuenta.reglaDeRiesgo.limitePerdidaMaximaEnCentavos
      : PISO_INICIAL_EN_CENTAVOS,
    maximoSaldoDiarioEnCentavos: cuenta.saldoEnCentavos,
    ultimaFechaHabil: fechaHabil,
    alcanzoObjetivo: cuenta.fase === "Evaluation" && cuenta.saldoEnCentavos >= objetivoEvaluacionEnCentavos(cuenta),
    pisosDiarios: { [fechaHabil]: cuenta.reglaDeRiesgo
      ? cuenta.tamanoEnCentavos - cuenta.reglaDeRiesgo.limitePerdidaMaximaEnCentavos : PISO_INICIAL_EN_CENTAVOS },
  };
}

export function observarCuentaSeguida(
  cuenta: CuentaSeguida,
  saldoEnCentavos: number,
  fechaHabil: string,
): CuentaSeguida {
  // Un inventario atrasado no puede hacer retroceder el piso diario.
  if (fechaHabil < cuenta.ultimaFechaHabil) return cuenta;
  let maximoSaldoDiarioEnCentavos = cuenta.maximoSaldoDiarioEnCentavos;
  let pisoQuemaEnCentavos = cuenta.pisoQuemaEnCentavos;

  if (fechaHabil !== cuenta.ultimaFechaHabil && cuenta.fase === "Evaluation") {
    maximoSaldoDiarioEnCentavos = Math.max(maximoSaldoDiarioEnCentavos, cuenta.saldoEnCentavos);
    pisoQuemaEnCentavos = pisoDiario(cuenta, maximoSaldoDiarioEnCentavos);
  }

  if (fechaHabil !== cuenta.ultimaFechaHabil
    && cuenta.fase === "Funded"
    && (esFtmoGrowth(cuenta) || esLucidFlex(cuenta))) {
    maximoSaldoDiarioEnCentavos = Math.max(maximoSaldoDiarioEnCentavos, cuenta.saldoEnCentavos);
    pisoQuemaEnCentavos = pisoDiario(cuenta, maximoSaldoDiarioEnCentavos);
  } else if (cuenta.fase === "Funded"
    && !esLucidFlex(cuenta)
    && saldoEnCentavos >= disparadorFundedEnCentavos(cuenta.codigoEmpresa)) {
    pisoQuemaEnCentavos = PISO_FUNDED_EN_CENTAVOS;
  }

  return {
    ...cuenta,
    saldoEnCentavos,
    pisoQuemaEnCentavos,
    maximoSaldoDiarioEnCentavos,
    ultimaFechaHabil: fechaHabil,
    alcanzoObjetivo: cuenta.alcanzoObjetivo
      || (cuenta.fase === "Evaluation" && saldoEnCentavos >= objetivoEvaluacionEnCentavos(cuenta)),
    pisosDiarios: {
      ...cuenta.pisosDiarios,
      [cuenta.ultimaFechaHabil]: cuenta.pisosDiarios?.[cuenta.ultimaFechaHabil] ?? cuenta.pisoQuemaEnCentavos,
      [fechaHabil]: cuenta.pisosDiarios?.[fechaHabil] ?? pisoQuemaEnCentavos,
    },
  };
}

/** Si falta el piso de una fecha pasada, no se lo reemplaza por el piso más alto de hoy. */
/** Lucid liquida al tocar el piso: una quema real también cierra en el piso o debajo; si toca y cierra arriba, no se quemó. */
export function tradeQuemoCuenta(minimumInCents: number, closingInCents: number | null, floorInCents: number): boolean {
  return minimumInCents <= floorInCents && closingInCents !== null && closingInCents <= floorInCents;
}

export function pisoDeQuemaDelTrade(cuenta: CuentaSeguida, minimumBusinessDate: string): number | null {
  const eod = cuenta.fase === "Evaluation" || esFtmoGrowth(cuenta) || esLucidFlex(cuenta);
  if (!eod) return cuenta.pisoQuemaEnCentavos;
  return cuenta.pisosDiarios?.[minimumBusinessDate]
    ?? (minimumBusinessDate === cuenta.ultimaFechaHabil ? cuenta.pisoQuemaEnCentavos : null);
}

export function detectarCambiosDeCuentas(
  cuentasDesaparecidas: readonly CuentaSeguida[],
  cuentasNuevas: readonly CuentaNueva[],
): readonly CambioDeCuenta[] {
  const disappeared = [...cuentasDesaparecidas].sort(porNombreExterno);
  const appeared = [...cuentasNuevas].sort(porNombreExterno);
  const usedDisappeared = new Set<string>();
  const usedAppeared = new Set<string>();
  const changes: CambioDeCuenta[] = [];

  const pair = (
    from: CuentaSeguida,
    to: CuentaNueva,
    cambio: Omit<CambioDeCuenta, "cuentaOrigen" | "cuentaDestino">,
  ) => {
    usedDisappeared.add(from.nombreCuentaExterno);
    usedAppeared.add(to.nombreCuentaExterno);
    changes.push({ ...cambio, cuentaOrigen: from.nombreCuentaExterno, cuentaDestino: to.nombreCuentaExterno });
  };

  // El paso de evaluación a funded tiene prioridad: conserva continuidad sin
  // afirmar una correspondencia propia de la prop firm.
  for (const to of appeared.filter((cuenta) => cuenta.fase === "Funded")) {
    const from = disappeared.find((candidate) =>
      !usedDisappeared.has(candidate.nombreCuentaExterno)
      && candidate.fase === "Evaluation"
      && candidate.alcanzoObjetivo
      && candidate.saldoEnCentavos > candidate.pisoQuemaEnCentavos
      && mismoPrograma(candidate, to));
    if (from) pair(from, to, {
      automatico: true,
      kind: "evaluation_to_funded",
      motivo: "La evaluación alcanzó el objetivo y fue reemplazada por una cuenta funded compatible.",
    });
  }

  // Un nombre de evaluación que reaparece con el saldo inicial representa una
  // vida nueva. El historial anterior nunca se sobrescribe.
  for (const to of appeared.filter((cuenta) => cuenta.fase === "Evaluation" && cuenta.saldoEnCentavos === SALDO_INICIAL_EN_CENTAVOS)) {
    const from = disappeared.find((candidate) =>
      !usedDisappeared.has(candidate.nombreCuentaExterno)
      && candidate.fase === "Evaluation"
      && mismoPrograma(candidate, to));
    if (from) pair(from, to, {
      automatico: true,
      kind: from.saldoEnCentavos <= from.pisoQuemaEnCentavos ? "reset_after_burn" : "reset",
      motivo: from.saldoEnCentavos <= from.pisoQuemaEnCentavos
        ? "La vida anterior alcanzó el piso y luego apareció una evaluación virgen."
        : "La evaluación reapareció con el saldo inicial y comienza una vida NODAL nueva.",
    });
  }

  // Nunca se confirma automáticamente la continuidad hacia Live.
  for (const to of appeared.filter((cuenta) => cuenta.fase === "Live")) {
    const from = disappeared.find((candidate) =>
      !usedDisappeared.has(candidate.nombreCuentaExterno)
      && candidate.fase === "Funded"
      && mismoPrograma(candidate, to));
    if (from) pair(from, to, {
      automatico: false,
      kind: "funded_to_live_review",
      motivo: "NODAL encontró una posible continuidad hacia Live que el usuario debe confirmar.",
    });
  }

  for (const from of disappeared.filter((cuenta) => !usedDisappeared.has(cuenta.nombreCuentaExterno))) {
    // Que una cuenta desaparezca no la quema: puede haber pasado a Funded o el conector
    // estaba apagado. Una quema real ya la marcó su trade.
    changes.push({
      automatico: false,
      cuentaOrigen: from.nombreCuentaExterno,
      kind: "review_disappearance",
      motivo: from.saldoEnCentavos <= from.pisoQuemaEnCentavos
        ? "La cuenta desapareció con el saldo en el piso de quema. Confirmá si se quemó."
        : from.fase === "Evaluation" && from.alcanzoObjetivo
          ? "La evaluación alcanzó el objetivo, pero todavía no apareció una cuenta funded compatible."
          : "La cuenta desapareció sin evidencia suficiente para determinar automáticamente la causa.",
      cuentaDestino: null,
    });
  }

  for (const to of appeared.filter((cuenta) => !usedAppeared.has(cuenta.nombreCuentaExterno))) {
    changes.push({
      automatico: false,
      cuentaOrigen: null,
      kind: "new_account",
      motivo: to.fase === "Live"
        ? "Apareció una cuenta Live sin una cuenta funded compatible; debe informarse su origen."
        : "Apareció una cuenta sin una vida anterior compatible.",
      cuentaDestino: to.nombreCuentaExterno,
    });
  }

  return changes;
}
