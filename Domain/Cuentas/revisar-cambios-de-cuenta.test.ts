import { describe, expect, it } from 'vitest';
import type { Decision } from '../Decisiones/aplicar-decisiones';
import type { VidaDeCuenta } from './armar-cuentas-prop';
import { revisarCambiosDeCuenta, type CambioDeCuenta } from './revisar-cambios-de-cuenta';

const vida = (cuenta: string, v: Partial<VidaDeCuenta> = {}): VidaDeCuenta => ({ cuenta, programa: { codigoEmpresa: 'LUCID', producto: 'Flex', fase: 'Evaluation', tamanoCentavos: 5_000_000 },
  primeraVezAt: '2026-12-10T12:00:00Z', ultimaVezAt: '2026-12-20T12:00:00Z', saldoInicialCentavos: 5_000_000, saldoActualCentavos: 5_050_000, estado: 'viva', quemadaAt: null,
  alcanzoObjetivo: false, diasOperados: null, pisoCentavos: 4_850_000, faltaConfirmar: 'piso', vieneDe: null, pasoA: null, ...v });
const FTMO = { codigoEmpresa: 'FTMO', producto: null, fase: 'Evaluation' as const, tamanoCentavos: 5_000_000 };
const precio: Decision = { clave: 'precio:A', solucion: 'cargar_precio', datos: { precioCentavos: 1 }, motivo: 'x' };
const datos = { cuentas: [vida('A'), vida('B', { estado: 'quemada', quemadaAt: '2026-12-15T12:00:00Z' }), vida('F', { programa: FTMO, faltaConfirmar: 'plan', pisoCentavos: null })],
  payouts: [{ cuenta: 'A', desde: '2026-12-18T12:00:00Z', at: '2026-12-18T13:00:00Z', montoCentavos: 200_000, diasGanadores: 5, cumpleRegla: true }], compradas: new Set(['A']), decisiones: [] as Decision[], periodosCerrados: new Set<string>() };
const revisar = (cambios: CambioDeCuenta[], v: Partial<typeof datos> = {}) => revisarCambiosDeCuenta(cambios, { ...datos, ...v }, new Date('2026-12-28T15:00:00Z'));
const error = (c: CambioDeCuenta, v: Partial<typeof datos> = {}) => revisar([c], v).errores[0] ?? null;
const PAYOUT = 'payout:A@2026-12-18T12:00:00Z';

describe('revisarCambiosDeCuenta', () => {
  it('carga y corrige un precio, solo en cuentas compradas', () => {
    expect(revisar([{ tipo: 'precio', cuenta: 'A', centavos: 13_415, origen: 'aporte_trader' }], { decisiones: [precio] }))
      .toMatchObject({ errores: [], anular: ['precio:A'], decisiones: [{ clave: 'precio:A', solucion: 'cargar_precio', datos: { precioCentavos: 13_415, origenFondos: 'aporte_trader' } }] });
    expect(error({ tipo: 'precio', cuenta: 'B', centavos: 1, origen: 'aporte_trader' })).toMatch(/no lleva precio/);
    expect(error({ tipo: 'precio', cuenta: 'A', centavos: -1, origen: 'aporte_trader' })).toMatch(/negativo/);
    expect(error({ tipo: 'precio', cuenta: 'Z', centavos: 1, origen: 'aporte_trader' })).toMatch(/no es una de tus cuentas/);
  });
  it('lo recibido de un payout no puede superar lo que salió de la cuenta', () => {
    expect(revisar([{ tipo: 'payout', clave: PAYOUT, recibidoCentavos: 178_842 }]).decisiones[0]).toMatchObject({ solucion: 'confirmar_payout', datos: { recibidoCentavos: 178_842 } });
    expect(error({ tipo: 'payout', clave: PAYOUT, recibidoCentavos: 200_001 })).toMatch(/no puede superar/);
    expect(error({ tipo: 'payout', clave: PAYOUT, recibidoCentavos: 0 })).toMatch(/mayor a cero/);
    expect(error({ tipo: 'payout', clave: 'payout:X@y', recibidoCentavos: 1 })).toMatch(/ya no existe/);
  });
  it('el piso tiene que ser posible para el plan y estar debajo del saldo', () => {
    expect(revisar([{ tipo: 'piso', cuenta: 'A', centavos: 4_950_300 }]).decisiones[0]).toMatchObject({ solucion: 'confirmar_piso', datos: { pisoCentavos: 4_950_300, at: '2026-12-28T15:00:00.000Z' } });
    expect(error({ tipo: 'piso', cuenta: 'A', centavos: 4_799_999 })).toMatch(/entre US\$ 48\.000,00 y US\$ 50\.100,00/);
    expect(error({ tipo: 'piso', cuenta: 'A', centavos: 5_010_001 })).toMatch(/entre/);
    expect(error({ tipo: 'piso', cuenta: 'F', centavos: 4_800_000 })).toMatch(/primero el plan/);
    expect(error({ tipo: 'piso', cuenta: 'B', centavos: 4_800_000 })).toMatch(/ya está cerrada/);
  });
  it('el plan solo se pregunta en FTMO, y una cerrada no se vuelve a quemar', () => {
    expect(error({ tipo: 'plan', cuenta: 'F', plan: 'Pro' })).toBeNull();
    expect(error({ tipo: 'plan', cuenta: 'A', plan: 'Pro' })).toMatch(/no es de FTMO/);
    expect(error({ tipo: 'quemada', cuenta: 'A' })).toBeNull();
    expect(error({ tipo: 'quemada', cuenta: 'B' })).toMatch(/ya está cerrada/);
  });
  it('deshace solo lo vigente', () => {
    expect(revisar([{ tipo: 'deshacer', clave: 'precio:A' }], { decisiones: [precio] })).toMatchObject({ errores: [], decisiones: [], anular: ['precio:A'] });
    expect(error({ tipo: 'deshacer', clave: 'precio:A' })).toMatch(/ya se deshizo/);
    expect(error({ tipo: 'deshacer', clave: 'punto_de_partida' }, { decisiones: [{ ...precio, clave: 'punto_de_partida', solucion: 'confirmar_punto_de_partida' }] })).toMatch(/ya se deshizo/);
  });
  it('no toca un mes cerrado ni acepta dos cambios para lo mismo', () => {
    const cerrado = { periodosCerrados: new Set(['2026-12']) };
    for (const c of [{ tipo: 'precio', cuenta: 'A', centavos: 1, origen: 'aporte_trader' }, { tipo: 'payout', clave: PAYOUT, recibidoCentavos: 1 }, { tipo: 'quemada', cuenta: 'A' }] as CambioDeCuenta[])
      expect(error(c, cerrado)).toMatch(/2026-12 ya está cerrado/);
    expect(revisar([{ tipo: 'quemada', cuenta: 'A' }, { tipo: 'quemada', cuenta: 'A' }]).errores).toEqual(['Hay dos cambios para lo mismo.']);
  });
});
