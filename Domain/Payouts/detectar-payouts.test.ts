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
  it('toda bajada sin un trade que la explique se propone, haya los días ganadores que haya', () => {
    const filas = [lectura('2026-12-07T15:11:00Z', 52_500), lectura('2026-12-08T13:00:00Z', 50_500)];
    expect(detectarPayouts(CUENTA, cincoDias, lecturasPlanas(filas))).toEqual([{ cuenta: CUENTA, desde: '2026-12-07T15:10:00Z', at: '2026-12-08T13:00:00Z', montoCentavos: 200_000 }]);
    expect(detectarPayouts(CUENTA, cincoDias.slice(0, 1), lecturasPlanas([lectura('2026-12-01T15:11:00Z', 50_500), lectura('2026-12-02T13:00:00Z', 50_000)]))).toMatchObject([{ montoCentavos: 50_000 }]);
  });
  it('una suba, o un saldo que no se mueve, no es un payout', () => {
    expect(detectarPayouts(CUENTA, cincoDias, lecturasPlanas([lectura('2026-12-07T15:11:00Z', 52_500), lectura('2026-12-08T13:00:00Z', 52_600)]))).toEqual([]);
    expect(detectarPayouts(CUENTA, cincoDias, lecturasPlanas([lectura('2026-12-08T13:00:00Z', 52_500)]))).toEqual([]);
  });
});
