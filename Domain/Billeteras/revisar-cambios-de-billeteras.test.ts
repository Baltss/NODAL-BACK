import { describe, expect, it } from 'vitest';
import type { Decision } from '../Decisiones/aplicar-decisiones';
import { armarBilleteras, type Flujo, type MovimientoCargado } from './armar-billeteras';
import { revisarCambiosDeBilleteras, type CambioDeBilleteras } from './revisar-cambios-de-billeteras';

const AHORA = new Date('2026-12-29T18:00:00.000Z');
const billeteras = [{ id: 'MM', nombre: 'Metamask', activa: true }, { id: 'BY', nombre: 'Bybit', activa: true }, { id: 'V', nombre: 'Vieja', activa: false }];
const conteo = (id: string, billetera: string, centavos: number, at = '2026-12-10T15:00:00Z'): MovimientoCargado => ({ id, tipo: 'conteo', billetera, centavos, destino: null, comisionCentavos: 0, at, nota: null });
const cargados = [conteo('c1', 'MM', 100_000), conteo('c2', 'MM', 90_000, '2026-12-11T15:00:00Z'), conteo('c3', 'BY', 5_000)];
const PAYOUT = 'payout:F@2026-12-11T10:00:00Z';
const flujos: Flujo[] = [{ clave: PAYOUT, at: '2026-12-11T10:00:00Z', tipo: 'payout', cuenta: 'F', nota: null, billetera: 'MM', destino: null, centavos: 100, comisionCentavos: 0, porRegistrar: false }];
const decisiones: Decision[] = [{ clave: PAYOUT, solucion: 'confirmar_payout', datos: { recibidoCentavos: 100, billetera: 'MM' }, motivo: 'x' }];
const datos = { billeteras: armarBilleteras(billeteras, cargados, flujos), cargados, flujos, decisiones, partidaAt: '2026-12-01T03:00:00.000Z' as string | null, periodosCerrados: new Set<string>() };
const revisar = (cambios: CambioDeBilleteras[], v: Partial<typeof datos> = {}) => revisarCambiosDeBilleteras(cambios, { ...datos, ...v }, AHORA);
const error = (c: CambioDeBilleteras, v: Partial<typeof datos> = {}) => revisar([c], v).errores[0] ?? null;
const mover = (c: Partial<Extract<CambioDeBilleteras, { centavos: number }>> = {}): CambioDeBilleteras =>
  ({ tipo: 'traspaso', billetera: 'MM', destino: 'BY', centavos: 5_000, comisionCentavos: 50, dia: '2026-12-20', nota: null, ...c });

describe('revisarCambiosDeBilleteras', () => {
  it('no deja dos billeteras activas con el mismo nombre', () => {
    expect(revisar([{ tipo: 'crear', nombre: ' Global66 ', saldoCentavos: 10 }]).guardar).toEqual([{ que: 'crear', nombre: 'Global66', saldoCentavos: 10, at: AHORA.toISOString() }]);
    expect(error({ tipo: 'crear', nombre: 'metamask', saldoCentavos: 0 })).toMatch(/Ya tenés/);
    expect(error({ tipo: 'crear', nombre: '  ', saldoCentavos: 0 })).toMatch(/nombre/);
    expect(error({ tipo: 'crear', nombre: 'Vieja', saldoCentavos: 0 })).toBeNull();
    expect(revisar([{ tipo: 'crear', nombre: 'A', saldoCentavos: 0 }, { tipo: 'crear', nombre: 'a', saldoCentavos: 0 }]).errores).toHaveLength(1);
    expect(error({ tipo: 'renombrar', billetera: 'MM', nombre: 'MetaMask' })).toBeNull();
    expect(error({ tipo: 'renombrar', billetera: 'MM', nombre: 'Bybit' })).toMatch(/Ya tenés/);
  });
  it('un movimiento necesita fecha posible, importe y otra billetera si es un traspaso', () => {
    expect(revisar([mover()]).guardar).toMatchObject([{ que: 'mover', movimiento: { tipo: 'traspaso', destino: 'BY', comisionCentavos: 50, at: '2026-12-20T15:00:00.000Z' } }]);
    expect(revisar([mover({ tipo: 'aporte', dia: '2026-12-29' })]).guardar).toMatchObject([{ movimiento: { destino: null, comisionCentavos: 0, at: AHORA.toISOString() } }]);
    expect(error(mover({ dia: '2026-12-30' }))).toMatch(/futura/);
    expect(error(mover({ dia: '2026-11-30' }))).toMatch(/punto de partida/);
    expect(error(mover({ centavos: 0 }))).toMatch(/mayor a cero/);
    expect(error(mover({ comisionCentavos: 5_000 }))).toMatch(/comisión/);
    for (const destino of [null, 'MM', 'V', 'otra']) expect(error(mover({ destino }))).toMatch(/a qué otra/);
    for (const billetera of ['V', 'otra']) expect(error(mover({ billetera }))).toMatch(/ya no existe/);
  });
  it('elimina la que se cargó por error; una usada, solo con saldo cero', () => {
    expect(revisar([{ tipo: 'eliminar', billetera: 'BY' }]).guardar).toEqual([{ que: 'anular', movimientos: ['c3'] }, { que: 'dar_de_baja', billetera: 'BY' }]);
    expect(error({ tipo: 'eliminar', billetera: 'MM' })).toMatch(/todavía tiene saldo/);
    const enCero = [...cargados, conteo('c4', 'MM', 0, '2026-12-12T15:00:00Z')];
    expect(revisar([{ tipo: 'eliminar', billetera: 'MM' }], { cargados: enCero, billeteras: armarBilleteras(billeteras, enCero, flujos) }).guardar).toEqual([{ que: 'dar_de_baja', billetera: 'MM' }]);
  });
  it('anula lo cargado a mano, menos el saldo con el que arrancó', () => {
    expect(revisar([{ tipo: 'anular', movimiento: 'c2' }]).guardar).toEqual([{ que: 'anular', movimientos: ['c2'] }]);
    expect(error({ tipo: 'anular', movimiento: 'c1' })).toMatch(/Corregir saldo/);
    expect(error({ tipo: 'anular', movimiento: 'nada' })).toMatch(/ya se anuló/);
  });
  it('asignar cambia solo la billetera de lo que ya estaba registrado', () => {
    expect(revisar([{ tipo: 'asignar', clave: PAYOUT, billetera: 'BY' }]).guardar).toEqual([{ que: 'decidir', decision: { ...decisiones[0], datos: { recibidoCentavos: 100, billetera: 'BY' } } }]);
    expect(error({ tipo: 'asignar', clave: PAYOUT, billetera: 'V' })).toMatch(/ya no existe/);
    expect(error({ tipo: 'asignar', clave: 'precio:X', billetera: 'BY' })).toMatch(/ya no existe/);
    expect(revisar([{ tipo: 'asignar', clave: PAYOUT, billetera: 'BY' }, { tipo: 'asignar', clave: PAYOUT, billetera: 'MM' }]).errores).toEqual(['Hay dos cambios para lo mismo.']);
  });
  it('no toca un mes cerrado y no carga nada antes del punto de partida', () => {
    const cerrado = { periodosCerrados: new Set(['2026-12']) };
    for (const c of [mover(), { tipo: 'anular', movimiento: 'c2' }, { tipo: 'asignar', clave: PAYOUT, billetera: 'BY' }] as CambioDeBilleteras[]) expect(error(c, cerrado)).toMatch(/2026-12 ya está cerrado/);
    expect(error({ tipo: 'crear', nombre: 'N', saldoCentavos: 0 }, { partidaAt: null })).toMatch(/punto de partida/);
  });
});
