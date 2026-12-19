import { describe, expect, it } from 'vitest';
import type { NinjaTelemetryRow } from '../../Domain/Trades/operation-probe';
import { armarTrades } from './SV_Trades';

let id = 0;
const fila = (cuenta: string, conexion: string, tipo: NinjaTelemetryRow['event_type'], at: string, payload: Record<string, unknown>): NinjaTelemetryRow => ({
  id: ++id, account_name: cuenta, connection_name: conexion, event_type: tipo, instrument: 'NQ 03-27', occurred_at: at, payload
});
const saldo = (cuenta: string, conexion: string, at: string, cash: number) =>
  fila(cuenta, conexion, 'balance', at, { cashValue: cash, netLiquidation: cash, unrealizedProfitLoss: 0, realizedProfitLoss: 0 });
const posicion = (cuenta: string, conexion: string, at: string, marketPosition: string, quantity: number) =>
  fila(cuenta, conexion, 'position', at, { marketPosition, quantity });

describe('armarTrades', () => {
  it('un cambio de nombre de la conexión no parte el trade', () => {
    const filas = [
      saldo('2234971', 'Live', '2026-12-11T20:00:00.000Z', 18000),
      posicion('2234971', 'Live', '2026-12-11T20:00:01.000Z', 'Short', 1),
      posicion('2234971', 'Broker - B', '2026-12-11T20:02:00.000Z', 'Flat', 0),
      saldo('2234971', 'Broker - B', '2026-12-11T20:02:01.000Z', 18100)
    ];
    const trades = armarTrades(filas, new Date('2026-12-11T21:00:00Z'));
    expect(trades).toHaveLength(1);
    expect(trades[0]).toMatchObject({ accountName: '2234971', status: 'closed', result: 100 });
  });
});
