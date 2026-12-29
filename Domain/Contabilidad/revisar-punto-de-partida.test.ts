import { describe, expect, it } from 'vitest';
import { revisarArrastre, revisarPuntoDePartida } from './revisar-punto-de-partida';

const AHORA = new Date('2026-12-30T15:00:00.000Z');
const estado = { partida: null, broker: [{ saldoCentavos: 1_000_000 }], vistas: ['2026-12-30T14:00:00.000Z'] };
const datos = { arrastreCentavos: 250_000, billeteras: [] };
const partida = { at: '2026-12-01T03:00:00.000Z', arrastreHeredadoCentavos: 1 };

describe('punto de partida', () => {
  it('fija el momento y el arrastre; que no haya cuentas prop no lo frena', () => {
    expect(revisarPuntoDePartida(datos, { ...estado, vistas: [] }, AHORA)).toMatchObject({ solucion: 'confirmar_punto_de_partida', datos: { at: AHORA.toISOString(), arrastreHeredadoCentavos: 250_000 } });
  });
  it('con el reloj de una PC adelantado, lo que ya se veía sigue siendo de antes; con uno disparatado, no se corre', () => {
    const at = (v: string) => (revisarPuntoDePartida(datos, { ...estado, vistas: [v] }, AHORA) as { datos: { at: string } }).datos.at;
    expect(at('2026-12-30T15:04:00.000Z')).toBe('2026-12-30T15:04:00.000Z');
    expect(at('2027-02-01T00:00:00.000Z')).toBe(AHORA.toISOString());
  });
  it('se hace una sola vez, con el saldo del broker a la vista y el arrastre sin signo', () => {
    expect(revisarPuntoDePartida(datos, { ...estado, partida }, AHORA)).toMatch(/Ya hiciste/);
    for (const broker of [[], [{ saldoCentavos: null }]]) expect(revisarPuntoDePartida(datos, { ...estado, broker }, AHORA)).toMatch(/saldo de tu broker/);
    expect(revisarPuntoDePartida({ ...datos, arrastreCentavos: -1 }, estado, AHORA)).toMatch(/sin signo/);
  });
  it('corregir el arrastre no mueve el momento, y con meses cerrados no se puede', () => {
    expect(revisarArrastre(5, partida, false)).toMatchObject({ datos: { at: partida.at, arrastreHeredadoCentavos: 5 } });
    expect(revisarArrastre(5, partida, true)).toMatch(/cerrados/);
    expect(revisarArrastre(5, null, false)).toMatch(/Primero/);
    expect(revisarArrastre(-5, partida, false)).toMatch(/sin signo/);
  });
});
