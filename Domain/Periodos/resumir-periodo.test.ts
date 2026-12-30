import { describe, expect, it } from 'vitest';
import type { VidaDeCuenta } from '../Cuentas/armar-cuentas-prop';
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
    const r = resumirPeriodo('2026-12', { libro, cuentas: [], payouts: [] });
    expect(r).toMatchObject({ saldoInicialBrokerCentavos: 1_000_000, resultadoTradesCentavos: 45_300, depositosCentavos: 497_700, retirosCentavos: -203_000, saldoFinalBrokerCentavos: 1_340_000 });
    expect(r.saldoInicialBrokerCentavos + r.resultadoTradesCentavos + r.depositosCentavos + r.retirosCentavos).toBe(r.saldoFinalBrokerCentavos);
  });

  it('cuenta los payouts confirmados del período y los que faltan confirmar', () => {
    const payouts = [
      { cuenta: 'A', desde: '2026-12-09T13:00:00Z', at: '2026-12-09T13:00:00Z', montoCentavos: 200_000, recibidoCentavos: 200_000, confirmado: true },
      { cuenta: 'B', desde: '2026-12-10T13:00:00Z', at: '2026-12-10T13:00:00Z', montoCentavos: 200_000, recibidoCentavos: 200_000, confirmado: false },
      { cuenta: 'C', desde: '2026-12-10T13:00:00Z', at: '2026-12-10T13:00:00Z', montoCentavos: 200_000, recibidoCentavos: 200_000, confirmado: false },
      { cuenta: 'E', desde: '2026-12-02T13:00:00Z', at: '2026-12-02T13:00:00Z', montoCentavos: 150_000, recibidoCentavos: 150_000, confirmado: true },
      { cuenta: 'D', desde: '2027-01-05T13:00:00Z', at: '2027-01-05T13:00:00Z', montoCentavos: 200_000, recibidoCentavos: 200_000, confirmado: false },
    ];
    expect(resumirPeriodo('2026-12', { libro: [], cuentas: [], payouts })).toMatchObject({ payoutsConfirmados: 2, payoutsConfirmadosCentavos: 350_000, payoutsPendientes: 2 });
  });

  it('ganancia realizada del período, arrastre y comisión salen de los eventos realizados del mes', () => {
    const realizado = {
      eventos: [
        { fecha: '2026-11-28T15:00:00Z', cadena: 'X', tipo: 'payout' as const, centavos: 900_000 },
        { fecha: '2026-12-05T15:00:00Z', cadena: 'H', tipo: 'payout' as const, centavos: 300_000 },
        { fecha: '2026-12-05T15:00:00Z', cadena: 'H', tipo: 'arrastre_recuperado' as const, centavos: -100_000 },
        { fecha: '2026-12-09T15:00:00Z', cadena: 'N', tipo: 'quema' as const, centavos: -20_000 },
      ],
      cadenas: [{ cuentas: ['V'], heredada: false, comprada: true, sinPrecio: true, sinOrigen: false, cerrada: false, acumuladoCentavos: -30_000 }],
      arrastrePendienteCentavos: 50_000,
    };
    expect(resumirPeriodo('2026-12', { libro: [], cuentas: [], payouts: [], realizado })).toMatchObject({
      gananciaRealizadaCentavos: 180_000, arrastreRecuperadoCentavos: 100_000, arrastrePerdidoCentavos: 0, arrastrePendienteCentavos: 50_000,
      flotanteCentavos: -80_000, comisionCentavos: 90_000, gananciaTraderCentavos: 90_000, cuentasSinPrecio: 1 });
  });

  it('cada mes se reparte con el acuerdo que valía ese mes, y suma toda la ganancia', () => {
    const realizado = { cadenas: [], arrastrePendienteCentavos: 0, eventos: ['2026-12', '2027-01'].map((m) => ({ fecha: `${m}-10T15:00:00Z`, cadena: 'X', tipo: 'payout' as const, centavos: 100_001 })) };
    const acuerdos = [{ desde: '2020-01', traderBps: 6_000, admins: [] }, { desde: '2027-01', traderBps: 5_000, admins: [{ admin: 'A', bps: 1_500 }] }];
    const de = (p: string) => resumirPeriodo(p, { libro: [], cuentas: [], payouts: [], realizado, acuerdos });
    expect(de('2026-12')).toMatchObject({ comisionCentavos: 40_000, comisionEtiqueta: '40%', gananciaTraderCentavos: 60_001, adminsCentavos: [], nodalCentavos: 40_000 });
    expect(de('2027-01')).toMatchObject({ comisionCentavos: 50_001, gananciaTraderCentavos: 50_000, adminsCentavos: [{ admin: 'A', centavos: 15_000 }], nodalCentavos: 35_001 });
  });

  it('una cuenta viva al punto de partida es heredada: no cuenta como comprada', () => {
    const cuentas = [
      { cuenta: 'H', programa: { fase: 'Evaluation' }, primeraVezAt: '2026-12-01T03:00:00Z' },
      { cuenta: 'N', programa: { fase: 'Evaluation' }, primeraVezAt: '2026-12-04T03:00:00Z' },
    ] as unknown as VidaDeCuenta[];
    expect(resumirPeriodo('2026-12', { libro: [], cuentas, payouts: [], partida: { at: '2026-12-01T03:00:00Z', arrastreHeredadoCentavos: 0 } }).cuentasCompradas).toBe(1);
  });
});
