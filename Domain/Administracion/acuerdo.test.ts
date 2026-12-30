import { describe, expect, it } from 'vitest';
import { calcularComisionDeMesa } from '../Contabilidad/ganancia-realizada';
import { acuerdoDe, repartirComision, type Acuerdo } from './acuerdo';

const acuerdo = (desde: string, traderBps: number, ...bps: number[]): Acuerdo => ({ desde, traderBps, admins: bps.map((b, i) => ({ admin: `admin${i}`, bps: b })) });

describe('acuerdo de reparto', () => {
  it('vale desde su mes hasta el próximo, sin tocar los anteriores', () => {
    const acuerdos = [acuerdo('2027-01', 5_000), acuerdo('2020-01', 6_000)];
    expect(['2019-12', '2026-12', '2027-01', '2027-06'].map((p) => acuerdoDe(acuerdos, p)?.traderBps ?? null)).toEqual([null, 6_000, 5_000, 5_000]);
  });

  it('50% trader, 25% y 12,5% a dos admins: NODAL se queda con el resto', () => {
    expect(repartirComision(10_000_000, 5_000_000, acuerdo('2020-01', 5_000, 2_500, 1_250))).toEqual({ admins: [{ admin: 'admin0', centavos: 2_500_000 }, { admin: 'admin1', centavos: 1_250_000 }], nodalCentavos: 1_250_000 });
  });

  it('un mes en pérdida no le toca nada a nadie; sin acuerdo, la comisión es toda de NODAL', () => {
    expect(repartirComision(-500_000, 0, acuerdo('2020-01', 6_000, 1_000))).toEqual({ admins: [{ admin: 'admin0', centavos: 0 }], nodalCentavos: 0 });
    expect(repartirComision(100_000, 50_000, null)).toEqual({ admins: [], nodalCentavos: 50_000 });
  });

  it('con cualquier ganancia y porcentajes suma exacto, sin negativos y a menos de un centavo de lo justo', () => {
    let semilla = 7;
    const azar = (n: number) => { semilla = (semilla * 48_271) % 2_147_483_647; return semilla % n; };
    for (let i = 0; i < 5_000; i += 1) {
      const traderBps = azar(10_001);
      let quedan = 10_000 - traderBps;
      const partes: number[] = [];
      while (quedan > 0 && partes.length < 4) { const b = 1 + azar(quedan); partes.push(b); quedan -= b; }
      const ganancia = azar(2_000_000);
      const comision = calcularComisionDeMesa(ganancia, 10_000 - traderBps).centavos;
      const r = repartirComision(ganancia, comision, acuerdo('2020-01', traderBps, ...partes));
      expect(r.admins.reduce((t, a) => t + a.centavos, r.nodalCentavos)).toBe(comision);
      for (const [centavos, bps] of [...r.admins.map((a, j) => [a.centavos, partes[j]]), [r.nodalCentavos, quedan]]) {
        expect(centavos).toBeGreaterThanOrEqual(0);
        expect(Math.abs(centavos - ganancia * bps / 10_000)).toBeLessThanOrEqual(1);
      }
    }
  });
});
