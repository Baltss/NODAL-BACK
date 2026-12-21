/**
 * Piso de quema de una cuenta prop para un día de trading. Lo único que importa es el
 * piso: sale del saldo inicial observado, el drawdown del programa y el máximo saldo de
 * cierre de los días anteriores (drawdown "end of day"). Único lugar que lo calcula.
 */
export type DatosDePiso = Readonly<{
  codigoEmpresa: string;
  producto: string | null;
  fase: 'Evaluation' | 'Funded' | 'Live';
  saldoInicialCentavos: number;
}>;

/** Drawdown por saldo inicial. shortcut: solo cuentas de 50.000 tienen regla; sumar otros tamaños acá cuando se confirmen. */
const DRAWDOWN_POR_SALDO_INICIAL: Readonly<Record<number, number>> = { 5_000_000: 200_000 };

/** Objetivo de ganancia de una evaluación, sobre el saldo inicial. */
export function objetivoDeEvaluacionCentavos(cuenta: DatosDePiso): number | null {
  if (!DRAWDOWN_POR_SALDO_INICIAL[cuenta.saldoInicialCentavos]) return null;
  return cuenta.codigoEmpresa === 'FTMO' ? 300_000 : 300_100;
}

/** Piso del día, dado el máximo saldo de cierre de los días anteriores. null si el programa no tiene regla. */
export function pisoDelDia(cuenta: DatosDePiso, maximoCierreAnteriorCentavos: number): number | null {
  const drawdown = DRAWDOWN_POR_SALDO_INICIAL[cuenta.saldoInicialCentavos];
  if (!drawdown) return null;
  const inicial = cuenta.saldoInicialCentavos;
  const sigueAlMaximo = Math.max(inicial - drawdown, maximoCierreAnteriorCentavos - drawdown);
  if (cuenta.codigoEmpresa === 'LUCID' && cuenta.producto === 'Flex') return Math.min(inicial + 10_000, sigueAlMaximo);
  if (cuenta.codigoEmpresa === 'FTMO' && cuenta.producto === 'Growth') return Math.min(inicial, sigueAlMaximo);
  if (cuenta.fase === 'Evaluation') return sigueAlMaximo;
  // Funded del resto: piso fijo hasta llegar al disparador; después queda bloqueado en inicial + 100.
  const disparador = inicial + (cuenta.codigoEmpresa === 'TOPSTEP' ? 200_000 : 210_000);
  return maximoCierreAnteriorCentavos >= disparador ? inicial + 10_000 : inicial - drawdown;
}

/** Lucid liquida al tocar el piso: una quema real toca el piso y además cierra en el piso o debajo. */
export function tradeQuemoCuenta(minimoCentavos: number, cierreCentavos: number, pisoCentavos: number): boolean {
  return minimoCentavos <= pisoCentavos && cierreCentavos <= pisoCentavos;
}
