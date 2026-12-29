import { describe, expect, it } from 'vitest';
import type { Decision } from '../Decisiones/aplicar-decisiones';
import type { DineroDecidido } from './detectar-movimientos-de-dinero';
import { revisarCambiosDeBroker, type CambioDeBroker } from './revisar-cambios-de-broker';

const CLAVE = 'dinero:2234971@2026-12-18T20:30:00Z';
const m: DineroDecidido = { cuenta: '2234971', desde: '2026-12-18T20:30:00Z', at: '2026-12-24T14:15:00Z', efectivoCentavos: 437_752, tradeNoInformadoCentavos: 0, tipo: 'deposito', registrado: null, pendienteCentavos: 437_752 };
const vigente: Decision = { clave: CLAVE, solucion: 'confirmar_movimiento', datos: { dineroCentavos: 1, tradesCentavos: 2 }, motivo: 'x' };
const SIN = { billetera: null, comisionCentavos: 0 };
const datos = { dinero: [m], numericas: new Map([['2234971', new Set(['2026-12'])], ['2423255', new Set<string>()]]), decisiones: [] as Decision[], billeteras: [{ id: 'BY', nombre: 'Bybit', activa: true }], periodosCerrados: new Set<string>() };
const revisar = (cambios: CambioDeBroker[], v: Partial<typeof datos> = {}) => revisarCambiosDeBroker(cambios, { ...datos, ...v });

describe('revisarCambiosDeBroker', () => {
  it('lo que no fue plata queda como trades que no llegaron: las dos partes siempre suman el movimiento', () => {
    for (const [dinero, trades] of [[437_752, 0], [0, 437_752], [300_000, 137_752], [-50_000, 487_752]])
      expect(revisar([{ tipo: 'dinero', clave: CLAVE, dineroCentavos: dinero, ...SIN }]).decisiones[0]).toMatchObject({ solucion: 'confirmar_movimiento', datos: { dineroCentavos: dinero, tradesCentavos: trades } });
  });
  it('un depósito guarda de qué billetera salió y lo que costó el envío; sin plata o del bolsillo, no hay envío', () => {
    const datosDe = (c: object) => revisar([{ tipo: 'dinero', clave: CLAVE, dineroCentavos: 437_752, billetera: 'BY', comisionCentavos: 2_300, ...c }]).decisiones[0].datos;
    expect(datosDe({})).toMatchObject({ billetera: 'BY', comisionCentavos: 2_300 });
    expect(datosDe({ billetera: 'personal' })).toEqual({ dineroCentavos: 437_752, tradesCentavos: 0, billetera: 'personal' });
    expect(datosDe({ dineroCentavos: 0, comisionCentavos: 0 })).toEqual({ dineroCentavos: 0, tradesCentavos: 437_752 });
    const error = (c: object) => revisar([{ tipo: 'dinero', clave: CLAVE, dineroCentavos: 437_752, ...SIN, ...c }]).errores[0];
    expect(error({ billetera: 'otra' })).toMatch(/ya no existe/);
    for (const comisionCentavos of [-1, 437_752]) expect(error({ billetera: 'BY', comisionCentavos })).toMatch(/comisión/);
  });
  it('volver a registrar reemplaza lo anterior; deshacer lo saca', () => {
    expect(revisar([{ tipo: 'dinero', clave: CLAVE, dineroCentavos: 0, ...SIN }], { decisiones: [vigente] })).toMatchObject({ errores: [], anular: [CLAVE], decisiones: [{ clave: CLAVE }] });
    expect(revisar([{ tipo: 'deshacer', clave: CLAVE }], { decisiones: [vigente] })).toMatchObject({ errores: [], anular: [CLAVE], decisiones: [] });
    expect(revisar([{ tipo: 'deshacer', clave: CLAVE }]).errores[0]).toMatch(/ya se deshizo/);
    expect(revisar([{ tipo: 'deshacer', clave: 'precio:A' }], { decisiones: [{ ...vigente, clave: 'precio:A', solucion: 'cargar_precio' }] }).errores[0]).toMatch(/ya se deshizo/);
  });
  it('confirma si una cuenta numérica es broker o prop, solo entre las propias', () => {
    expect(revisar([{ tipo: 'tipo_de_cuenta', cuenta: '2423255', es: 'prop' }]).decisiones[0]).toMatchObject({ clave: 'numerica:2423255', datos: { tipo: 'prop' } });
    expect(revisar([{ tipo: 'tipo_de_cuenta', cuenta: '99', es: 'prop' }]).errores[0]).toMatch(/no es una de tus cuentas/);
  });
  it('no toca un mes cerrado, un movimiento inexistente ni dos veces lo mismo', () => {
    const periodosCerrados = new Set(['2026-12']);
    expect(revisar([{ tipo: 'dinero', clave: CLAVE, dineroCentavos: 0, ...SIN }], { periodosCerrados }).errores[0]).toMatch(/2026-12 ya está cerrado/);
    expect(revisar([{ tipo: 'tipo_de_cuenta', cuenta: '2234971', es: 'prop' }], { periodosCerrados }).errores[0]).toMatch(/2026-12 ya está cerrado/);
    expect(revisar([{ tipo: 'tipo_de_cuenta', cuenta: '2423255', es: 'prop' }], { periodosCerrados }).errores).toEqual([]);
    expect(revisar([{ tipo: 'dinero', clave: 'dinero:X@y', dineroCentavos: 0, ...SIN }]).errores[0]).toMatch(/ya no existe/);
    expect(revisar([{ tipo: 'dinero', clave: CLAVE, dineroCentavos: 0, ...SIN }, { tipo: 'dinero', clave: CLAVE, dineroCentavos: 1, ...SIN }]).errores).toEqual(['Hay dos cambios para lo mismo.']);
  });
});
