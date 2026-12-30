import { acuerdoDe, repartirComision, type Acuerdo } from '../Administracion/acuerdo';
import { calcularComisionDeMesa, type Cadena, type EventoRealizado, type PuntoDePartida } from '../Contabilidad/ganancia-realizada';
import type { VidaDeCuenta } from '../Cuentas/armar-cuentas-prop';
import type { MovimientoDelLibro } from '../Libro/armar-libro';
import type { PayoutDecidido } from '../Payouts/detectar-payouts';
import { periodoDe } from './periodo';

export type ResumenDelPeriodo = Readonly<{
  periodo: string;
  saldoInicialBrokerCentavos: number;
  resultadoTradesCentavos: number;
  depositosCentavos: number;
  retirosCentavos: number;
  saldoFinalBrokerCentavos: number;
  payoutsConfirmados: number;
  /** Lo recibido, no lo que salió de las cuentas. */
  payoutsConfirmadosCentavos: number;
  payoutsPendientes: number;
  cuentasCompradas: number;
  cuentasQuemadas: number;
  pasesAFunded: number;
  /** Lo realizado en el período: payouts y cuentas que se cerraron. */
  gananciaRealizadaCentavos: number;
  /** Incluido en la ganancia: lo que cambió en meses ya cerrados. */
  ajusteDeCerradosCentavos: number;
  /** Resultado abierto de las cadenas vivas (a hoy, no al cierre del período). */
  flotanteCentavos: number;
  comisionCentavos: number;
  comisionEtiqueta: string;
  gananciaTraderCentavos: number;
  /** Cómo se divide la comisión: lo de cada admin y lo que queda para NODAL. */
  adminsCentavos: readonly Readonly<{ admin: string; centavos: number }>[];
  nodalCentavos: number;
  /** Cuentas compradas sin precio cargado: mientras haya, la ganancia está incompleta. */
  cuentasSinPrecio: number;
}>;

const TRADES = new Set<MovimientoDelLibro['tipo']>(['trade', 'sin_cobertura', 'conflicto', 'trade_no_informado']);

/** Saldo del broker antes del primer movimiento que cuenta. */
export const aperturaDelLibro = (libro: readonly MovimientoDelLibro[]) => libro[0] ? libro[0].saldoDespuesCentavos - libro[0].resultadoCentavos : 0;

/**
 * Resumen de un período del titular. El saldo final es siempre el inicial más los
 * movimientos: si no cuadra con el broker real, la diferencia está en el libro, no acá.
 */
export function resumirPeriodo(periodo: string, datos: Readonly<{
  libro: readonly MovimientoDelLibro[];
  cuentas: readonly VidaDeCuenta[];
  payouts: readonly PayoutDecidido[];
  partida?: PuntoDePartida | null;
  acuerdos?: readonly Acuerdo[];
  ajusteDeCerradosCentavos?: number;
  realizado?: Readonly<{ eventos: readonly EventoRealizado[]; cadenas: readonly Cadena[] }>;
}>): ResumenDelPeriodo {
  const { libro, cuentas, payouts, partida, realizado } = datos;
  const enPeriodo = libro.filter((m) => periodoDe(m.fecha) === periodo);
  const anteriores = libro.filter((m) => periodoDe(m.fecha) < periodo);
  const saldoInicial = anteriores.at(-1)?.saldoDespuesCentavos ?? aperturaDelLibro(libro);
  const suma = <T,>(lista: readonly T[], valor: (x: T) => number) => lista.reduce((t, x) => t + valor(x), 0);
  const delLibro = (filtro: (m: MovimientoDelLibro) => boolean) => suma(enPeriodo.filter(filtro), (m) => m.resultadoCentavos);
  const delPeriodo = payouts.filter((p) => periodoDe(p.at) === periodo);
  const confirmados = delPeriodo.filter((p) => p.confirmado);
  const eventos = (realizado?.eventos ?? []).filter((e) => periodoDe(e.fecha) === periodo);
  const ajuste = datos.ajusteDeCerradosCentavos ?? 0;
  const ganancia = suma(eventos, (e) => e.centavos) + ajuste;
  const acuerdo = acuerdoDe(datos.acuerdos ?? [], periodo);
  const comision = calcularComisionDeMesa(ganancia, acuerdo && 10_000 - acuerdo.traderBps);
  const reparto = repartirComision(ganancia, comision.centavos, acuerdo);
  return {
    periodo,
    saldoInicialBrokerCentavos: saldoInicial,
    resultadoTradesCentavos: delLibro((m) => TRADES.has(m.tipo)),
    depositosCentavos: delLibro((m) => m.tipo === 'deposito'),
    retirosCentavos: delLibro((m) => m.tipo === 'retiro'),
    saldoFinalBrokerCentavos: enPeriodo.at(-1)?.saldoDespuesCentavos ?? saldoInicial,
    payoutsConfirmados: confirmados.length,
    payoutsConfirmadosCentavos: suma(confirmados, (p) => p.recibidoCentavos),
    payoutsPendientes: delPeriodo.filter((p) => !p.confirmado).length,
    // Las que ya tenía al punto de partida no son compras.
    cuentasCompradas: cuentas.filter((c) => c.programa.fase === 'Evaluation' && periodoDe(c.primeraVezAt) === periodo
      && (!partida || c.primeraVezAt > partida.at) && !partida?.cuentas.some((d) => d.cuenta === c.cuenta)).length,
    cuentasQuemadas: cuentas.filter((c) => c.quemadaAt && periodoDe(c.quemadaAt) === periodo).length,
    pasesAFunded: cuentas.filter((c) => c.estado === 'paso_a_funded' && periodoDe(c.ultimaVezAt) === periodo).length,
    gananciaRealizadaCentavos: ganancia,
    ajusteDeCerradosCentavos: ajuste,
    flotanteCentavos: suma((realizado?.cadenas ?? []).filter((c) => !c.cerrada), (c) => c.acumuladoCentavos),
    comisionCentavos: comision.centavos,
    comisionEtiqueta: comision.etiqueta,
    gananciaTraderCentavos: Math.max(ganancia, 0) - comision.centavos,
    adminsCentavos: reparto.admins,
    nodalCentavos: reparto.nodalCentavos,
    cuentasSinPrecio: (realizado?.cadenas ?? []).filter((c) => c.sinPrecio).length,
  };
}
