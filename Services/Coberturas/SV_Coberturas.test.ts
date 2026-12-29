import { describe, expect, it } from 'vitest';
import type { FilaTelemetria } from '../../Domain/Trades/estado-en-vivo';
import { leerCuentas } from '../Trades/SV_Trades';
import { armarCoberturas } from './SV_Coberturas';

let id = 0;
const fila = (pc: string, cuenta: string, tipo: FilaTelemetria['event_type'], at: string, payload: Record<string, unknown>) => ({
  id: ++id, conector_id: pc, account_name: cuenta, connection_name: 'Lucid', event_type: tipo, instrument: tipo === 'balance' ? null : 'NQ 03-27',
  occurred_at: `2026-12-11T${at}Z`, payload
});
const trade = (pc: string, cuenta: string, direccion: 'Long' | 'Short', antes: number, despues: number) => [
  fila(pc, cuenta, 'balance', '20:00:00.000', { cashValue: antes, netLiquidation: antes, unrealizedProfitLoss: 0 }),
  fila(pc, cuenta, 'position', '20:00:05.000', { marketPosition: direccion, quantity: 1 }),
  fila(pc, cuenta, 'position', '20:05:00.000', { marketPosition: 'Flat', quantity: 0 }),
  fila(pc, cuenta, 'balance', '20:05:01.000', { cashValue: despues, netLiquidation: despues, unrealizedProfitLoss: 0 })
];

describe('armarCoberturas', () => {
  it('empareja el broker de una PC con las props de la PC de una identidad (#71, 11/12)', () => {
    const { coberturas, propsSinBroker } = armarCoberturas(leerCuentas([
      ...trade('pc-titular', '2234971', 'Short', 18_000, 18_600),
      ...trade('pc-identidad', 'LFE05096653910086', 'Long', 50_000, 47_900),
      ...trade('pc-identidad', 'LFE05096653910087', 'Long', 50_000, 47_900)
    ], new Date('2026-12-11T21:00:00Z')));

    expect(coberturas).toHaveLength(1);
    expect(coberturas[0]).toMatchObject({ estado: 'ready', resultadoBrokerEnCentavos: 60_000 });
    expect(coberturas[0].props.map((p) => p.accountName)).toEqual(['LFE05096653910086', 'LFE05096653910087']);
    expect(propsSinBroker).toEqual([]);
  });
});
