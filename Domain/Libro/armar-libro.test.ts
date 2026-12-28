import { describe, expect, it } from 'vitest';
import type { Cobertura, TradeClasificado } from '../Cobertura/emparejar-broker-y-props';
import type { DineroDecidido } from '../Dinero/detectar-movimientos-de-dinero';
import { armarLibro } from './armar-libro';
import { repartirExacto } from './repartir-resultado';

const trade = (accountName: string, abiertoAt: string, planoAt: string, saldoInicial: number, saldoFinal: number, rol: TradeClasificado['rol'] = 'broker') =>
  ({ accountName, abiertoAt, planoAt, ultimoEventoAt: planoAt, saldoInicial, saldoFinal, rol }) as TradeClasificado;

const cobertura = (broker: TradeClasificado, resultado: number, props: string[]): Cobertura => ({
  broker, copiador: [], resultadoBrokerEnCentavos: resultado, estado: props.length ? 'ready' : 'unmatched',
  props: props.map((p) => trade(p, broker.abiertoAt, broker.planoAt!, 50_000, 50_000, 'prop')),
  cuentasSinTrade: [], reparto: repartirExacto(resultado, props), manual: null,
});

describe('armarLibro', () => {
  it('el reparto suma exacto el resultado del broker: el redondeo va a la primera cuenta', () => {
    const libro = armarLibro([cobertura(trade('2234971', '2026-12-10T17:58:44Z', '2026-12-10T18:01:06Z', 17_431.7, 17_431.8), 10, ['LFE03', 'LFE01', 'LFE02'])], [], []);
    expect(libro[0].lineas).toEqual([{ cuenta: 'LFE01', centavos: 4 }, { cuenta: 'LFE02', centavos: 3 }, { cuenta: 'LFE03', centavos: 3 }]);
    expect(libro[0].lineas.reduce((t, l) => t + l.centavos, 0)).toBe(10);
  });

  it('un trade que llega tarde queda en su lugar y el saldo corriente se recalcula', () => {
    const tarde = cobertura(trade('2234971', '2026-12-17T15:42:29Z', '2026-12-17T15:50:00Z', 19_844.9, 18_693.42), -115_148, []);
    const antes = cobertura(trade('2234971', '2026-12-16T20:30:07Z', '2026-12-16T20:35:00Z', 19_150.64, 19_844.9), 69_426, []);
    const libro = armarLibro([tarde, antes], [], []);
    expect(libro.map((m) => [m.fecha, m.saldoDespuesCentavos])).toEqual([
      ['2026-12-16T20:35:00Z', 1_984_490],
      ['2026-12-17T15:50:00Z', 1_869_342],
    ]);
  });

  it('depósitos, retiros y trades no informados entran en la cadena de saldos', () => {
    const t1 = cobertura(trade('2234971', '2026-12-17T15:54:40Z', '2026-12-17T15:56:00Z', 18_693.42, 18_397.42), -29_600, []);
    const t2 = cobertura(trade('2234971', '2026-12-17T18:03:22Z', '2026-12-17T18:10:00Z', 16_367.42, 16_199.22), -16_820, []);
    const libro = armarLibro([t1, t2], [], [
      { cuenta: '2234971', desde: '2026-12-17T15:56:00Z', at: '2026-12-17T16:00:00Z', efectivoCentavos: -203_000, tradeNoInformadoCentavos: 0, tipo: 'retiro', registrado: null, pendienteCentavos: -203_000 },
    ]);
    expect(libro.map((m) => [m.tipo, m.saldoDespuesCentavos])).toEqual([
      ['sin_cobertura', 1_839_742], ['retiro', 1_636_742], ['sin_cobertura', 1_619_922],
    ]);
  });

  it('un movimiento registrado como parte plata y parte trades se separa, y el saldo final es el mismo', () => {
    const t1 = cobertura(trade('2234971', '2026-12-18T20:21:05Z', '2026-12-18T20:30:00Z', 13_359.76, 12_779.02), -58_074, []);
    const m = { cuenta: '2234971', desde: '2026-12-18T20:30:00Z', at: '2026-12-24T14:15:00Z', efectivoCentavos: 437_752, tradeNoInformadoCentavos: 0, tipo: 'deposito' as const };
    const saldos = (d: object) => armarLibro([t1], [], [{ ...m, ...d } as DineroDecidido]).slice(1).map((x) => [x.tipo, x.resultadoCentavos, x.saldoDespuesCentavos]);
    expect(saldos({ registrado: null, pendienteCentavos: 437_752 })).toEqual([['deposito', 437_752, 1_715_654]]);
    expect(saldos({ registrado: { dineroCentavos: -50_000, tradesCentavos: 487_752 }, pendienteCentavos: 0 })).toEqual([['trade_no_informado', 487_752, 1_765_654], ['retiro', -50_000, 1_715_654]]);
  });
});
