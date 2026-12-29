import { describe, expect, it } from 'vitest';
import { estadoDeConectores, type Instalacion } from './estado-de-conectores';

const AHORA = new Date('2026-12-29T18:00:00.000Z');
const LEANDRO = { id: 'l', nombre: 'Leandro', color: null, estado: 'activa' };
const pc = (id: string, identidad: Instalacion['identidad'], hace: number | null, version = '0.19'): Instalacion =>
  ({ id, identidad, version, creadoAt: '2026-12-01T00:00:00.000Z', ultimaSenalAt: hace === null ? null : new Date(AHORA.getTime() - hace * 1000).toISOString() });
const ver = (...pcs: Instalacion[]) => estadoDeConectores(pcs, '0.19', AHORA).map((c) => [c.id, c.enLinea, c.desactualizado]);

describe('estadoDeConectores', () => {
  it('de cada identidad vale la última instalación que dio señal', () => {
    expect(ver(pc('vieja', LEANDRO, 90_000), pc('nueva', LEANDRO, 10), pc('mia', null, 500, '0.18'))).toEqual([['mia', false, true], ['nueva', true, false]]);
  });
  it('las de una identidad que no está activa van al final', () => {
    expect(ver(pc('pausa', { ...LEANDRO, id: 'a', nombre: 'Alanis', estado: 'inactiva' }, 10), pc('nueva', LEANDRO, 10), pc('mia', null, 10)).map(([id]) => id)).toEqual(['mia', 'nueva', 'pausa']);
  });
  it('dos PCs en línea de la misma identidad se ven las dos', () => {
    expect(ver(pc('a', null, 10), pc('b', null, 20), pc('c', null, 9_999))).toEqual([['a', true, false], ['b', true, false]]);
  });
  it('está en línea hasta dos minutos después de la última señal; sin ninguna, nunca lo estuvo', () => {
    expect(ver(pc('a', null, 120))[0][1]).toBe(true);
    expect(ver(pc('a', null, 121))[0][1]).toBe(false);
    expect(ver(pc('a', null, null))).toEqual([['a', false, false]]);
  });
});
