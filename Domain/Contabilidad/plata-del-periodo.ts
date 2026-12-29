import type { Concepto, EstadoDeBilleteras } from '../Billeteras/armar-billeteras';
import { periodoDe } from '../Periodos/periodo';

export type PlataDelPeriodo = Readonly<Record<Concepto, number>> & Readonly<{
  /** Broker más billeteras al empezar. */
  inicial: number;
  trades: number;
  final: number;
  brokerFinal: number;
  billeterasFinal: number;
  /** Lo que puso el trader, menos lo que se llevó, desde el punto de partida. El resto de lo que tiene es resultado. */
  capital: number;
}>;

/**
 * Cómo se movió la plata del trader en un mes. Siempre cierra: lo que tenía, más lo que entró y menos lo que salió, es lo
 * que tiene. El broker sale del libro; `brokerQuieto` es lo que hay en cuentas broker que todavía no operaron.
 */
export function plataDelPeriodo(periodo: string, datos: Readonly<{
  broker: Readonly<{ aperturaDelLibro: number; inicial: number; final: number; trades: number }>;
  brokerQuieto: number;
  billeteras: EstadoDeBilleteras;
}>): PlataDelPeriodo {
  const { broker, brokerQuieto, billeteras: { saldos, totales, lineas } } = datos;
  const suma = (concepto: Concepto, entra: (p: string) => boolean) => totales.filter((t) => t.concepto === concepto && entra(periodoDe(t.at))).reduce((t, x) => t + x.centavos, 0);
  const apertura = saldos.reduce((t, b) => t + b.inicialCentavos, 0);
  const enBilleteras = (entra: (p: string) => boolean) => apertura + lineas.filter((l) => entra(periodoDe(l.at))).reduce((t, l) => t + l.centavos, 0);
  const delMes = (concepto: Concepto) => suma(concepto, (p) => p === periodo);
  const hasta = (p: string) => p <= periodo;
  const billeterasFinal = enBilleteras(hasta);
  return {
    inicial: broker.inicial + brokerQuieto + enBilleteras((p) => p < periodo), trades: broker.trades,
    payouts: delMes('payouts'), compras: delMes('compras'), aportes: delMes('aportes'), retiros: delMes('retiros'),
    comisiones: delMes('comisiones'), ajustes: delMes('ajustes'), sinAsignar: delMes('sinAsignar'),
    final: broker.final + brokerQuieto + billeterasFinal, brokerFinal: broker.final + brokerQuieto, billeterasFinal,
    capital: broker.aperturaDelLibro + brokerQuieto + apertura + suma('aportes', hasta) + suma('retiros', hasta),
  };
}
