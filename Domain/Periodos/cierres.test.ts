import { describe, expect, it } from 'vitest';
import { ajusteDeCerrados, impedimentoParaCerrar, impedimentoParaReabrir, mesPorCerrar, type MesCerrado } from './cierres';

const PARTIDA = '2026-12-01T12:00:00Z';
const AHORA = new Date('2027-03-10T12:00:00Z');
const cerrado = (periodo: string, gananciaRealizadaCentavos: number) => ({ periodo, resumen: { gananciaRealizadaCentavos } }) as MesCerrado;

describe('cierres', () => {
  it('se cierran en orden, de a un mes terminado; lo de la app anterior no cuenta', () => {
    expect([mesPorCerrar(PARTIDA, []), mesPorCerrar(PARTIDA, ['2026-11']), mesPorCerrar(PARTIDA, ['2026-11', '2026-12'])]).toEqual(['2026-12', '2026-12', '2027-01']);
    const cerrar = (p: string, cerrados: string[] = []) => impedimentoParaCerrar(p, PARTIDA, new Set(cerrados), AHORA);
    expect(cerrar('2026-12', ['2026-11'])).toBeNull();
    expect(cerrar('2027-01')).toBe('Primero hay que cerrar 12/2026.');
    expect(cerrar('2027-01', ['2026-12'])).toBeNull();
    expect(cerrar('2026-12', ['2026-12'])).toMatch(/ya está cerrado/);
    expect(cerrar('2027-03', ['2026-12', '2027-01', '2027-02'])).toMatch(/no terminó/);
    expect(cerrar('2026-11')).toMatch(/anterior/);
    expect(impedimentoParaCerrar('2026-12', null, new Set(), AHORA)).toMatch(/punto de partida/);
  });

  it('se reabre solo el último, y nunca uno de la app anterior', () => {
    const reabrir = (p: string) => impedimentoParaReabrir(p, PARTIDA, new Set(['2026-11', '2026-12', '2027-01']));
    expect([reabrir('2027-01'), reabrir('2026-12'), reabrir('2026-11'), reabrir('2027-02')]).toEqual([null, expect.stringMatching(/que siguen/), expect.stringMatching(/app anterior/), expect.stringMatching(/no está cerrado/)]);
  });

  it('lo que cambió en un mes cerrado va al primero abierto, una sola vez', () => {
    // Diciembre se cerró en -3.000 (arrastre dado por perdido) y hoy, con la cuenta marcada, da 0.
    const hoy = (p: string) => ({ '2026-12': 0, '2027-01': 1_000 })[p] ?? 0;
    const diciembre = cerrado('2026-12', -300_000);
    expect(ajusteDeCerrados('2027-01', PARTIDA, [cerrado('2026-11', 999), diciembre], hoy)).toBe(300_000);
    expect(ajusteDeCerrados('2027-02', PARTIDA, [diciembre], hoy)).toBe(0);
    // Enero se cierra con el ajuste adentro: en febrero ya no queda nada por ajustar.
    expect(ajusteDeCerrados('2027-02', PARTIDA, [diciembre, cerrado('2027-01', 301_000)], hoy)).toBe(0);
    expect(ajusteDeCerrados('2027-01', null, [], hoy)).toBe(0);
  });
});
