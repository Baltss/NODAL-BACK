import type { VidaDeCuenta } from '../Cuentas/armar-cuentas-prop';
import type { MovimientoDelLibro } from '../Libro/armar-libro';
import type { PropuestaDePayout } from '../Payouts/detectar-payouts';
import { periodoDe } from './periodo';

export type ResumenDelPeriodo = Readonly<{
  periodo: string;
  saldoInicialBrokerCentavos: number;
  resultadoTradesCentavos: number;
  depositosCentavos: number;
  retirosCentavos: number;
  saldoFinalBrokerCentavos: number;
  payoutsConfirmados: number;
  payoutsConfirmadosCentavos: number;
  payoutsPendientes: number;
  cuentasCompradas: number;
  cuentasQuemadas: number;
  pasesAFunded: number;
}>;

const TRADES = new Set<MovimientoDelLibro['tipo']>(['trade', 'sin_cobertura', 'conflicto', 'trade_no_informado']);

/**
 * Resumen de un período del titular. El saldo final es siempre el inicial más los
 * movimientos: si no cuadra con el broker real, la diferencia está en el libro, no acá.
 */
export function resumirPeriodo(
  periodo: string,
  libro: readonly MovimientoDelLibro[],
  cuentas: readonly VidaDeCuenta[],
  payouts: readonly (PropuestaDePayout & { confirmado: boolean })[],
): ResumenDelPeriodo {
  const enPeriodo = libro.filter((m) => periodoDe(m.fecha) === periodo);
  const anteriores = libro.filter((m) => periodoDe(m.fecha) < periodo);
  const saldoInicial = anteriores.at(-1)?.saldoDespuesCentavos
    ?? (enPeriodo[0] ? enPeriodo[0].saldoDespuesCentavos - enPeriodo[0].resultadoCentavos : 0);
  const suma = (filtro: (m: MovimientoDelLibro) => boolean) => enPeriodo.filter(filtro).reduce((t, m) => t + m.resultadoCentavos, 0);
  const delPeriodo = payouts.filter((p) => periodoDe(p.at) === periodo);
  // Confirmado cuenta aunque no cumpla la regla (lo decidió el trader); pendiente solo si la cumple.
  const confirmados = delPeriodo.filter((p) => p.confirmado);
  return {
    periodo,
    saldoInicialBrokerCentavos: saldoInicial,
    resultadoTradesCentavos: suma((m) => TRADES.has(m.tipo)),
    depositosCentavos: suma((m) => m.tipo === 'deposito'),
    retirosCentavos: suma((m) => m.tipo === 'retiro'),
    saldoFinalBrokerCentavos: enPeriodo.at(-1)?.saldoDespuesCentavos ?? saldoInicial,
    payoutsConfirmados: confirmados.length,
    payoutsConfirmadosCentavos: confirmados.reduce((t, p) => t + p.montoCentavos, 0),
    payoutsPendientes: delPeriodo.filter((p) => !p.confirmado && p.cumpleRegla).length,
    cuentasCompradas: cuentas.filter((c) => c.programa.fase === 'Evaluation' && periodoDe(c.primeraVezAt) === periodo).length,
    cuentasQuemadas: cuentas.filter((c) => c.quemadaAt && periodoDe(c.quemadaAt) === periodo).length,
    pasesAFunded: cuentas.filter((c) => c.estado === 'paso_a_funded' && periodoDe(c.ultimaVezAt) === periodo).length,
  };
}
