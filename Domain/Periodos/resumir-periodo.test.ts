import { describe, expect, it } from 'vitest';
import type { MovimientoDelLibro } from '../Libro/armar-libro';
import { resumirPeriodo } from './resumir-periodo';

const mov = (fecha: string, tipo: MovimientoDelLibro['tipo'], resultadoCentavos: number, saldoDespuesCentavos: number): MovimientoDelLibro =>
  ({ fecha, tipo, clave: fecha, cuentaBroker: '2234971', resultadoCentavos, lineas: [], saldoDespuesCentavos });

describe('resumirPeriodo', () => {
  it('saldo inicial + trades + depósitos + retiros = saldo final, y lo de otros meses no entra', () => {
    const libro = [
      mov('2026-11-30T20:00:00Z', 'trade', 10_000, 1_000_000),
      mov('2026-12-02T15:00:00Z', 'trade', 50_000, 1_050_000),
      mov('2026-12-09T20:19:00Z', 'deposito', 497_700, 1_547_700),
      mov('2026-12-17T18:00:00Z', 'retiro', -203_000, 1_344_700),
      mov('2026-12-18T15:00:00Z', 'sin_cobertura', -4_700, 1_340_000),
      mov('2027-01-02T15:00:00Z', 'trade', 1_000, 1_341_000),
    ];
    const r = resumirPeriodo('2026-12', libro, [], []);
    expect(r).toMatchObject({ saldoInicialBrokerCentavos: 1_000_000, resultadoTradesCentavos: 45_300, depositosCentavos: 497_700, retirosCentavos: -203_000, saldoFinalBrokerCentavos: 1_340_000 });
    expect(r.saldoInicialBrokerCentavos + r.resultadoTradesCentavos + r.depositosCentavos + r.retirosCentavos).toBe(r.saldoFinalBrokerCentavos);
  });

  it('cuenta payouts confirmados y pendientes del período; una bajada sin la regla solo cuenta si el trader la confirmó', () => {
    const payouts = [
      { cuenta: 'A', at: '2026-12-09T13:00:00Z', montoCentavos: 200_000, diasGanadores: 5, cumpleRegla: true, confirmado: true },
      { cuenta: 'B', at: '2026-12-10T13:00:00Z', montoCentavos: 200_000, diasGanadores: 5, cumpleRegla: true, confirmado: false },
      { cuenta: 'C', at: '2026-12-10T13:00:00Z', montoCentavos: 200_000, diasGanadores: 1, cumpleRegla: false, confirmado: false },
      { cuenta: 'E', at: '2026-12-02T13:00:00Z', montoCentavos: 150_000, diasGanadores: 1, cumpleRegla: false, confirmado: true },
      { cuenta: 'D', at: '2027-01-05T13:00:00Z', montoCentavos: 200_000, diasGanadores: 5, cumpleRegla: true, confirmado: false },
    ];
    expect(resumirPeriodo('2026-12', [], [], payouts)).toMatchObject({ payoutsConfirmados: 2, payoutsConfirmadosCentavos: 350_000, payoutsPendientes: 1 });
  });
});
