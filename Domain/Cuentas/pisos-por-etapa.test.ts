import { describe, expect, it } from 'vitest';
import { pisoDeEtapa, pisosPorEtapa } from './pisos-por-etapa';
import type { DatosDePiso } from './reglas-de-piso';

const LUCID: DatosDePiso = { codigoEmpresa: 'LUCID', producto: 'Flex', fase: 'Funded', saldoInicialCentavos: 5_000_000 };
const pisos = (saldo: number, cuenta = LUCID, seguida: Parameters<typeof pisosPorEtapa>[2] = null) => { const p = pisosPorEtapa(cuenta, saldo, seguida); return [1, 2, 3, 9].map((e) => pisoDeEtapa(p, e)); };

describe('pisosPorEtapa', () => {
  it('en la primera es el inicial y en la segunda sale de su único cierre; después no se puede saber', () => {
    expect(pisos(5_118_350)).toEqual([4_800_000, 4_918_350, null, null]);
    // Un primer día perdedor no baja el piso.
    expect(pisos(4_930_000)).toEqual([4_800_000, 4_800_000, null, null]);
  });
  it('si el saldo ya alcanzó el tope, el piso está fijo en cualquier etapa', () => {
    expect(pisos(5_342_100)).toEqual([4_800_000, 5_010_000, 5_010_000, 5_010_000]);
    // En Tradeify evaluación nunca se fija.
    expect(pisos(5_290_000, { ...LUCID, codigoEmpresa: 'TRADEFY', producto: 'Select', fase: 'Evaluation' })).toEqual([4_800_000, 5_090_000, null, null]);
  });
  it('si la app la siguió desde el principio, sabe el piso de la etapa en la que está; si el trader dice otra, no', () => {
    expect(pisos(5_030_000, LUCID, { etapa: 3, mejorCierreCentavos: 5_150_000 })).toEqual([4_800_000, 4_830_000, 4_950_000, null]);
  });
  it('un plan sin regla lo pide siempre; el de FTMO Pro no incluye la pérdida diaria', () => {
    expect(pisos(5_000_000, { ...LUCID, codigoEmpresa: 'OTRA', saldoInicialCentavos: 2_500_000 })).toEqual([null, null, null, null]);
    expect(pisos(5_050_000, { ...LUCID, codigoEmpresa: 'FTMO', producto: 'Pro' })).toEqual([4_700_000, 4_750_000, null, null]);
  });
});
