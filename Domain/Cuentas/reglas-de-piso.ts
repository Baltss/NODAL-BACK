/**
 * Piso de quema de una cuenta prop para un día de trading: el mejor saldo de cierre de los
 * días anteriores menos el drawdown del plan ("end of day"). Único lugar con las reglas de las firmas.
 */
export type DatosDePiso = Readonly<{
  codigoEmpresa: string;
  producto: string | null;
  fase: 'Evaluation' | 'Funded' | 'Live';
  saldoInicialCentavos: number;
}>;

type Regla = Readonly<{
  drawdown: number;
  /** Ganancia para pasar la evaluación. */
  objetivo: number;
  /** El piso deja de subir en saldo inicial + tope. null: nunca se fija. */
  tope: number | null;
  /** Pérdida máxima en un día, si pasarla quema la cuenta. */
  perdidaDiaria?: number;
  /** El piso no sigue a los cierres: salta al tope cuando un cierre llega a saldo inicial + esto. */
  saltaEn?: number;
  /** Con el primer payout el piso pasa al tope, aunque el saldo no haya llegado. */
  seFijaConPayout?: true;
}>;

/** En dólares, por firma, plan y tamaño (en miles). Un plan que no está acá no tiene regla: se le pide el piso al trader. */
const REGLAS: Readonly<Record<string, Regla>> = {
  'LUCID Flex 25': { drawdown: 1_000, objetivo: 1_250, tope: 100 },
  'LUCID Flex 50': { drawdown: 2_000, objetivo: 3_000, tope: 100 },
  // Tradeify: en evaluación el piso no se fija.
  'TRADEFY Select 25': { drawdown: 1_000, objetivo: 1_500, tope: null },
  'TRADEFY Select 50': { drawdown: 2_000, objetivo: 3_000, tope: null },
  'TRADEFY Select Flex 25': { drawdown: 1_000, objetivo: 1_500, tope: 100, seFijaConPayout: true },
  'TRADEFY Select Flex 50': { drawdown: 2_000, objetivo: 3_000, tope: 100, seFijaConPayout: true },
  // FTMO: valores vigentes desde el 05/11/2026.
  'FTMO Growth 50': { drawdown: 2_000, objetivo: 3_000, tope: 0 },
  'FTMO Growth 100': { drawdown: 3_000, objetivo: 6_000, tope: 0 },
  'FTMO Growth 150': { drawdown: 4_500, objetivo: 9_000, tope: 0 },
  'FTMO Pro 50': { drawdown: 3_000, objetivo: 3_000, tope: 0, perdidaDiaria: 1_000 },
  'FTMO Pro 100': { drawdown: 4_500, objetivo: 6_000, tope: 0, perdidaDiaria: 1_500 },
  'FTMO Pro 150': { drawdown: 6_000, objetivo: 9_000, tope: 0, perdidaDiaria: 2_000 },
};

/** Las demás firmas en 50K, con la regla general de la app actual. */
function reglaGeneral({ codigoEmpresa, fase, saldoInicialCentavos }: DatosDePiso): Regla | null {
  if (saldoInicialCentavos !== 5_000_000 || codigoEmpresa === 'FTMO') return null;
  const base = { drawdown: 2_000, objetivo: 3_000 };
  return fase === 'Evaluation' ? { ...base, tope: null } : { ...base, tope: 100, saltaEn: codigoEmpresa === 'TOPSTEP' ? 2_000 : 2_100 };
}

/** La regla de una cuenta, en centavos; null si su plan no tiene. */
export function reglaDePiso(cuenta: DatosDePiso) {
  const regla = REGLAS[`${cuenta.codigoEmpresa} ${cuenta.producto} ${cuenta.saldoInicialCentavos / 100_000}`] ?? reglaGeneral(cuenta);
  if (!regla) return null;
  const inicial = cuenta.saldoInicialCentavos;
  const drawdown = regla.drawdown * 100;
  const maximo = regla.tope === null ? Infinity : inicial + regla.tope * 100;
  const segunCierres = (mejorCierre: number) => regla.saltaEn !== undefined
    ? (mejorCierre >= inicial + regla.saltaEn * 100 ? maximo : inicial - drawdown)
    : Math.min(maximo, Math.max(inicial, mejorCierre) - drawdown);
  return {
    drawdownCentavos: drawdown,
    objetivoCentavos: inicial + regla.objetivo * 100,
    pisoMaximoCentavos: maximo,
    seFijaConPayout: regla.seFijaConPayout ?? false,
    /** Piso de un día, con el mejor cierre de los días anteriores y el saldo con el que empieza. */
    pisoDelDia: (mejorCierre: number, saldoAlEmpezar: number) =>
      Math.max(segunCierres(mejorCierre), regla.perdidaDiaria ? saldoAlEmpezar - regla.perdidaDiaria * 100 : -Infinity),
    /** Sin la pérdida diaria: es el piso que se guarda y se sigue. */
    pisoSegunCierres: segunCierres,
    /** Ya no puede subir más: no importa qué cierres hubo antes. */
    estaFijo: (mejorCierre: number) => segunCierres(mejorCierre) === maximo,
  };
}

/** Decisión del titular: se quema si el trade toca el piso y además cierra en el piso o debajo. */
export function tradeQuemoCuenta(minimoCentavos: number, cierreCentavos: number, pisoCentavos: number): boolean {
  return minimoCentavos <= pisoCentavos && cierreCentavos <= pisoCentavos;
}
