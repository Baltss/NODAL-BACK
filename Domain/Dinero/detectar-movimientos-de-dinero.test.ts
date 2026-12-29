import { describe, expect, it } from 'vitest';
import type { FilaTelemetria } from '../Trades/estado-en-vivo';
import type { Trade } from '../Trades/armar-trades';
import { claves } from '../Incidencias/claves';
import { detectarMovimientosDeDinero, lecturasPlanas } from './detectar-movimientos-de-dinero';

const trade = (abiertoAt: string, planoAt: string, saldoInicial: number, saldoFinal: number): Trade => ({
  accountName: '2234971', connectionName: 'Live', direccion: 'Long', quantity: 1, instrumentos: ['NQ 03-27'], cantidadEjecuciones: 2, orden: null, dineroEnMedio: null,
  abiertoAt, planoAt, ultimoEventoAt: planoAt, asentadoAt: planoAt, estado: 'closed', eventoAperturaId: 1,
  saldoInicial, saldoFinal, resultado: Math.round((saldoFinal - saldoInicial) * 100) / 100, minimoNetLiq: null, minimoNetLiqAt: null
});
let id = 0;
const lectura = (at: string, cash: number, realizado: number): FilaTelemetria => ({
  id: ++id, account_name: '2234971', connection_name: 'Live', event_type: 'balance', instrument: null, occurred_at: at,
  payload: { cashValue: cash, netLiquidation: cash, unrealizedProfitLoss: 0, realizedProfitLoss: realizado }
});

describe('detectarMovimientosDeDinero', () => {
  it('un retiro entre dos trades (tu −2.030 del 17/12)', () => {
    const trades = [trade('2026-12-17T15:54:40Z', '2026-12-17T15:56:00Z', 18_693.42, 18_397.42), trade('2026-12-17T18:03:22Z', '2026-12-17T18:10:00Z', 16_367.42, 16_199.22)];
    const filas = [lectura('2026-12-17T15:56:01Z', 18_397.42, -1_447.48), lectura('2026-12-17T16:00:00Z', 16_367.42, -1_447.48)];
    expect(detectarMovimientosDeDinero('2234971', trades, lecturasPlanas(filas))).toEqual([
      { cuenta: '2234971', desde: '2026-12-17T15:56:00Z', at: '2026-12-17T16:00:00Z', efectivoCentavos: -203_000, tradeNoInformadoCentavos: 0, tipo: 'retiro' }
    ]);
  });

  it('un salto que explica el P&L realizado es un trade que Ninja no informó, no un retiro', () => {
    const trades = [trade('2026-12-14T19:36:06Z', '2026-12-14T19:40:00Z', 17_972.42, 17_771.22), trade('2026-12-15T00:47:27Z', '2026-12-15T01:00:00Z', 17_244.74, 18_928.26)];
    const filas = [lectura('2026-12-14T19:40:01Z', 17_771.22, -900), lectura('2026-12-14T20:40:00Z', 17_244.74, -1_426.48)];
    expect(detectarMovimientosDeDinero('2234971', trades, lecturasPlanas(filas))).toMatchObject([{ efectivoCentavos: 0, tradeNoInformadoCentavos: -52_648, tipo: 'trade_no_informado' }]);
  });

  it('el reinicio diario del P&L realizado (17:00 NY) no se confunde con un movimiento', () => {
    const trades = [trade('2026-12-09T20:00:00Z', '2026-12-09T20:30:00Z', 5_000, 5_086.56), trade('2026-12-10T14:37:49Z', '2026-12-10T14:41:27Z', 10_063.56, 10_200)];
    // depósito de 4.977 a la mañana siguiente; el realizado volvió a 0 en el corte de las 17:00 NY
    const filas = [lectura('2026-12-09T20:31:00Z', 5_086.56, 86.56), lectura('2026-12-10T13:00:00Z', 5_086.56, 0), lectura('2026-12-10T13:30:00Z', 10_063.56, 0)];
    expect(detectarMovimientosDeDinero('2234971', trades, lecturasPlanas(filas))).toMatchObject([{ efectivoCentavos: 497_700, tradeNoInformadoCentavos: 0, tipo: 'deposito' }]);
  });

  it('entre trades sin diferencia no hay nada', () => {
    const trades = [trade('2026-12-01T15:00:00Z', '2026-12-01T15:05:00Z', 100, 200), trade('2026-12-01T16:00:00Z', '2026-12-01T16:05:00Z', 200, 150)];
    expect(detectarMovimientosDeDinero('2234971', trades, [])).toEqual([]);
  });

  it('la clave no cambia cuando llegan datos nuevos: ni otra lectura ni el trade siguiente', () => {
    const t1 = trade('2026-12-18T14:00:00Z', '2026-12-18T14:10:00Z', 12_000, 12_500);
    const filas = [lectura('2026-12-18T14:11:00Z', 12_500, 500), lectura('2026-12-18T15:00:00Z', 10_500, 500)];
    const claveDe = (trades: Trade[], f: FilaTelemetria[]) => detectarMovimientosDeDinero('2234971', trades, lecturasPlanas(f)).map((m) => [claves.dinero(m), m.at, m.efectivoCentavos]);
    const esperado = [['dinero:2234971@2026-12-18T14:10:00Z', '2026-12-18T15:00:00Z', -200_000]];
    expect(claveDe([t1], filas)).toEqual(esperado);
    expect(claveDe([t1], [...filas, lectura('2026-12-28T20:00:00Z', 10_500, 0)])).toEqual(esperado);
    expect(claveDe([t1, trade('2026-12-28T21:00:00Z', '2026-12-28T21:05:00Z', 10_500, 10_600)], filas)).toEqual(esperado);
  });

  it('lo que se movió en medio de un trade aparece una sola vez, con la clave de ese trade', () => {
    const t = { ...trade('2026-12-11T16:22:47Z', '2026-12-11T16:31:41Z', 20_000, 22_933), resultado: 4_993, dineroEnMedio: { at: '2026-12-11T16:25:00Z', monto: -2_060 } };
    expect(detectarMovimientosDeDinero('2234971', [t], lecturasPlanas([lectura('2026-12-11T16:40:00Z', 22_933, 2_454)]))).toEqual([
      { cuenta: '2234971', desde: '2026-12-11T16:22:47Z', at: '2026-12-11T16:25:00Z', efectivoCentavos: -206_000, tradeNoInformadoCentavos: 0, tipo: 'retiro' }]);
  });
});
