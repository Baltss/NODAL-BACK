import { describe, expect, it } from 'vitest';
import type { Trade } from '../Trades/armar-trades';
import type { FilaTelemetria } from '../Trades/estado-en-vivo';
import { lecturasPlanas } from '../Dinero/detectar-movimientos-de-dinero';
import { detectarPayouts } from './detectar-payouts';

const CUENTA = 'LFF05096533610024';
const trade = (dia: string, saldoInicial: number, saldoFinal: number): Trade => ({
  accountName: CUENTA, connectionName: 'Lucid', direccion: 'Short', quantity: 1, instrumentos: ['NQ 03-27'], cantidadEjecuciones: 2, orden: null, dineroEnMedio: null,
  abiertoAt: `${dia}T15:00:00Z`, planoAt: `${dia}T15:10:00Z`, ultimoEventoAt: `${dia}T15:10:00Z`, asentadoAt: `${dia}T15:10:10Z`,
  estado: 'closed', eventoAperturaId: 1, saldoInicial, saldoFinal, resultado: saldoFinal - saldoInicial, minimoNetLiq: null, minimoNetLiqAt: null
});
let id = 0;
const lectura = (at: string, cash: number): FilaTelemetria => ({
  id: ++id, account_name: CUENTA, connection_name: 'Lucid', event_type: 'balance', instrument: null, occurred_at: at,
  payload: { cashValue: cash, netLiquidation: cash, unrealizedProfitLoss: 0, realizedProfitLoss: 0 }
});
// Cinco días ganadores seguidos: 50.000 → 52.500
const cincoDias = ['2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04', '2026-12-07'].map((dia, i) => trade(dia, 50_000 + i * 500, 50_500 + i * 500));

describe('detectarPayouts', () => {
  it('una bajada sin trades después de 5 días ganadores es un payout (Ale, −2.000 por cuenta)', () => {
    const filas = [lectura('2026-12-07T15:11:00Z', 52_500), lectura('2026-12-08T13:00:00Z', 50_500)];
    expect(detectarPayouts(CUENTA, '2026-11-30T12:00:00Z', cincoDias, lecturasPlanas(filas))).toEqual([
      { cuenta: CUENTA, desde: expect.any(String), at: '2026-12-08T13:00:00Z', montoCentavos: 200_000, diasGanadores: 5, cumpleRegla: true }
    ]);
  });

  it('con menos de 5 días ganadores la bajada se informa pero no cumple la regla', () => {
    const filas = [lectura('2026-12-04T15:11:00Z', 52_000), lectura('2026-12-05T13:00:00Z', 50_000)];
    expect(detectarPayouts(CUENTA, '2026-11-30T12:00:00Z', cincoDias.slice(0, 4), lecturasPlanas(filas))).toMatchObject([{ diasGanadores: 4, cumpleRegla: false }]);
  });

  it('los días ganadores se cuentan desde el último payout', () => {
    const despues = [trade('2026-12-09', 50_500, 51_000), trade('2026-12-10', 51_000, 51_500)];
    const filas = [lectura('2026-12-07T15:11:00Z', 52_500), lectura('2026-12-08T13:00:00Z', 50_500),
      lectura('2026-12-10T15:11:00Z', 51_500), lectura('2026-12-11T13:00:00Z', 49_500)];
    expect(detectarPayouts(CUENTA, '2026-11-30T12:00:00Z', [...cincoDias, ...despues], lecturasPlanas(filas)).map((p) => [p.diasGanadores, p.cumpleRegla]))
      .toEqual([[5, true], [2, false]]);
  });
});
