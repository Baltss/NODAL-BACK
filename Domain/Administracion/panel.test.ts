import { expect, it } from 'vitest';
import { parteDeAdmin, parteDeNodal, sumarMeses, type MesDeTrader } from './panel';

const mes = (periodo: string, gananciaCentavos: number, nodalCentavos: number, ...admins: [string, number][]): MesDeTrader => ({ periodo, gananciaCentavos, nodalCentavos, adminsCentavos: admins.map(([admin, centavos]) => ({ admin, centavos })) });

it('suma por mes lo de todos; una pérdida no resta', () => {
  const traders = [[mes('2026-12', 100_000, 25_000, ['ale', 15_000]), mes('2027-01', 50_000, 20_000)], [mes('2026-12', -300_000, 0, ['ale', 0])], [mes('2026-12', 40_000, 16_000)]];
  expect(sumarMeses(traders, parteDeNodal)).toEqual([{ periodo: '2027-01', facturacionCentavos: 50_000, parteCentavos: 20_000 }, { periodo: '2026-12', facturacionCentavos: 140_000, parteCentavos: 41_000 }]);
  expect(sumarMeses(traders, parteDeAdmin('ale')).map((m) => m.parteCentavos)).toEqual([0, 15_000]);
});
