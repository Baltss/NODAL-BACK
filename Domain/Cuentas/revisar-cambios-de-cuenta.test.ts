import { describe, expect, it } from 'vitest';
import type { Decision } from '../Decisiones/aplicar-decisiones';
import type { VidaDeCuenta } from './armar-cuentas-prop';
import { revisarCambiosDeCuenta, type CambioDeCuenta } from './revisar-cambios-de-cuenta';

const vida = (cuenta: string, v: Partial<VidaDeCuenta> = {}): VidaDeCuenta => ({ cuenta, programa: { codigoEmpresa: 'LUCID', producto: 'Flex', fase: 'Evaluation', tamanoCentavos: 5_000_000 },
  primeraVezAt: '2026-12-10T12:00:00Z', ultimaVezAt: '2026-12-20T12:00:00Z', saldoInicialCentavos: 5_000_000, saldoActualCentavos: 5_050_000, estado: 'viva', quemadaAt: null, pasoALiveAt: null,
  alcanzoObjetivo: false, diasOperados: null, pisoCentavos: 4_850_000, faltaConfirmar: 'piso', vieneDe: null, pasoA: null, ...v });
const FTMO = { codigoEmpresa: 'FTMO', producto: null, fase: 'Evaluation' as const, tamanoCentavos: 5_000_000 };
const precio: Decision = { clave: 'precio:A', solucion: 'cargar_precio', datos: { precioCentavos: 1 }, motivo: 'x' };
const datos = { cuentas: [vida('A'), vida('B', { estado: 'quemada', quemadaAt: '2026-12-15T12:00:00Z' }), vida('F', { programa: FTMO, faltaConfirmar: 'plan', pisoCentavos: null })],
  payouts: [{ cuenta: 'A', desde: '2026-12-18T12:00:00Z', at: '2026-12-18T13:00:00Z', montoCentavos: 200_000 }], compradas: new Set(['A']), sinOrigen: new Set<string>(), decisiones: [] as Decision[], billeteras: [{ id: 'MM', nombre: 'Metamask', activa: true }, { id: 'V', nombre: 'Vieja', activa: false }], partidaAt: '2026-12-01T03:00:00.000Z' as string | null, periodosCerrados: new Set<string>() };
const revisar = (cambios: CambioDeCuenta[], v: Partial<typeof datos> = {}) => revisarCambiosDeCuenta(cambios, { ...datos, ...v }, new Date('2026-12-28T15:00:00Z'));
const error = (c: CambioDeCuenta, v: Partial<typeof datos> = {}) => revisar([c], v).errores[0] ?? null;
const LLEGO = { billetera: 'MM', dia: '2026-12-20' };
const PAYOUT = 'payout:A@2026-12-18T12:00:00Z';

describe('revisarCambiosDeCuenta', () => {
  it('carga y corrige un precio, solo en cuentas compradas', () => {
    expect(revisar([{ tipo: 'precio', cuenta: 'A', centavos: 13_415, billetera: 'personal' }], { decisiones: [precio] }))
      .toMatchObject({ errores: [], anular: ['precio:A'], decisiones: [{ clave: 'precio:A', solucion: 'cargar_precio', datos: { precioCentavos: 13_415, billetera: 'personal' } }] });
    expect(error({ tipo: 'precio', cuenta: 'B', centavos: 1, billetera: 'personal' })).toMatch(/no lleva precio/);
    expect(error({ tipo: 'precio', cuenta: 'A', centavos: -1, billetera: 'personal' })).toMatch(/negativo/);
    expect(error({ tipo: 'precio', cuenta: 'Z', centavos: 1, billetera: 'personal' })).toMatch(/no es una de tus cuentas/);
  });
  it('lo recibido de un payout no puede superar lo que salió de la cuenta', () => {
    expect(revisar([{ tipo: 'payout', clave: PAYOUT, recibidoCentavos: 178_842, ...LLEGO }]).decisiones[0]).toMatchObject({ solucion: 'confirmar_payout', datos: { recibidoCentavos: 178_842 } });
    expect(error({ tipo: 'payout', clave: PAYOUT, recibidoCentavos: 200_001, ...LLEGO })).toMatch(/no puede superar/);
    expect(error({ tipo: 'payout', clave: PAYOUT, recibidoCentavos: 0, ...LLEGO })).toMatch(/mayor a cero/);
    expect(error({ tipo: 'payout', clave: 'payout:X@y', recibidoCentavos: 1, ...LLEGO })).toMatch(/ya no existe/);
  });
  it('un payout llega entre que salió de la cuenta y hoy, a una billetera propia o al bolsillo', () => {
    const payout = { tipo: 'payout' as const, clave: PAYOUT, recibidoCentavos: 1, ...LLEGO };
    expect(revisar([payout]).decisiones[0].datos).toEqual({ recibidoCentavos: 1, billetera: 'MM', at: '2026-12-20T15:00:00.000Z' });
    expect(revisar([{ ...payout, billetera: null, dia: '2026-12-28' }]).decisiones[0].datos).toEqual({ recibidoCentavos: 1, at: '2026-12-28T15:00:00.000Z' });
    for (const dia of ['2026-12-17', '2026-12-29', '2026-02-30', 'ayer']) expect(error({ ...payout, dia })).toMatch(/entre el 18\/12\/2026 y hoy/);
    for (const billetera of ['V', 'otra']) expect(error({ ...payout, billetera })).toMatch(/ya no existe/);
    expect(error({ tipo: 'precio', cuenta: 'A', centavos: 1, billetera: 'V' })).toMatch(/ya no existe/);
  });
  it('un payout a mano: en cualquier Funded, abierta o cerrada, desde el punto de partida', () => {
    const FUNDED = { codigoEmpresa: 'LUCID', producto: 'Flex', fase: 'Funded' as const, tamanoCentavos: 5_000_000 };
    const cuentas = [vida('A'), vida('G', { programa: FUNDED }), vida('Q', { programa: FUNDED, estado: 'paso_a_live', pasoALiveAt: '2026-12-15T12:00:00Z' })];
    const manual = (cuenta: string, v = {}) => ({ tipo: 'payout_manual' as const, cuenta, recibidoCentavos: 450_000, ...LLEGO, ...v });
    expect(revisar([manual('G'), manual('Q')], { cuentas })).toMatchObject({ errores: [], decisiones: [{ clave: 'payout:G@2026-12-20T15:00:00.000Z', solucion: 'payout_manual', datos: { recibidoCentavos: 450_000, billetera: 'MM', at: '2026-12-20T15:00:00.000Z' } }, { clave: 'payout:Q@2026-12-20T15:00:00.000Z' }] });
    const mal = (c: CambioDeCuenta, v = {}) => error(c, { cuentas, ...v });
    expect(mal(manual('A'))).toMatch(/evaluación/);
    expect(mal(manual('G', { recibidoCentavos: 0 }))).toMatch(/mayor a cero/);
    expect(mal(manual('G', { dia: '2026-12-29' }))).toMatch(/futura/);
    expect(mal(manual('G', { dia: '2026-11-30' }))).toMatch(/punto de partida/);
    expect(mal(manual('G', { billetera: 'V' }))).toMatch(/ya no existe/);
    expect(mal(manual('G'), { periodosCerrados: new Set(['2026-12']) })).toMatch(/ya está cerrado/);
    // Corregirlo lo deja como cargado a mano, sin el tope de lo que salió de la cuenta.
    const payouts = [{ cuenta: 'G', desde: '2026-12-20T15:00:00.000Z', at: '2026-12-22T15:00:00.000Z', montoCentavos: 1, manual: true as const }];
    const clave = 'payout:G@2026-12-20T15:00:00.000Z';
    // Se repite el día en que llegó, o la clave de uno al que se le corrigió la fecha.
    for (const dia of ['2026-12-20', '2026-12-22']) expect(mal(manual('G', { dia }), { payouts })).toMatch(/Ya registraste/);
    expect(mal(manual('G', { dia: '2026-12-21' }), { payouts })).toBeNull();
    expect(revisar([{ tipo: 'payout', clave, recibidoCentavos: 500_000, ...LLEGO, dia: '2026-12-21' }], { cuentas, payouts })).toMatchObject({ errores: [], anular: [clave], decisiones: [{ clave, solucion: 'payout_manual', datos: { recibidoCentavos: 500_000, at: '2026-12-21T15:00:00.000Z' } }] });
    expect(mal({ tipo: 'no_es_payout', clave }, { payouts })).toMatch(/deshacelo/);
  });
  it('pasó a Live: solo Funded, también si la app la había dado por quemada', () => {
    const FUNDED = { codigoEmpresa: 'LUCID', producto: 'Flex', fase: 'Funded' as const, tamanoCentavos: 5_000_000 };
    const cuentas = [vida('A'), vida('G', { programa: FUNDED }), vida('Q', { programa: FUNDED, estado: 'quemada', quemadaAt: '2026-12-15T12:00:00Z' }), vida('L', { programa: FUNDED, estado: 'paso_a_live' })];
    const live = (cuenta: string) => ({ tipo: 'paso_a_live' as const, cuenta });
    expect(revisar([live('G'), live('Q')], { cuentas })).toMatchObject({ errores: [], anular: ['live:G', 'quema:G', 'live:Q', 'quema:Q'], decisiones: [{ clave: 'live:G', solucion: 'paso_a_live', datos: { at: '2026-12-28T15:00:00.000Z' } }, { clave: 'live:Q' }] });
    expect(error(live('A'), { cuentas })).toMatch(/evaluación/);
    expect(error(live('L'), { cuentas })).toMatch(/ya figura/);
    expect(error(live('Q'), { cuentas, periodosCerrados: new Set(['2026-12']) })).toMatch(/2026-12 ya está cerrado/);
  });
  it('"ya la tenía" saca el precio que se le había cargado; solo en cuentas que figuran como compradas', () => {
    expect(revisar([{ tipo: 'ya_la_tenia', cuenta: 'A' }], { decisiones: [precio] })).toMatchObject({ errores: [], anular: ['heredada:A', 'precio:A'], decisiones: [{ clave: 'heredada:A', solucion: 'ya_la_tenia' }] });
    expect(error({ tipo: 'ya_la_tenia', cuenta: 'B' })).toMatch(/ya tiene su origen/);
    expect(error({ tipo: 'ya_la_tenia', cuenta: 'A' }, { periodosCerrados: new Set(['2026-12']) })).toMatch(/ya está cerrado/);
    expect(revisar([{ tipo: 'deshacer', clave: 'heredada:A' }], { decisiones: [{ clave: 'heredada:A', solucion: 'ya_la_tenia', datos: {}, motivo: 'x' }] }).errores).toEqual([]);
  });
  it('una Funded sin origen: ya la tenía, o viene de una evaluación; nunca lleva precio', () => {
    const FUNDED = { codigoEmpresa: 'LUCID', producto: 'Flex', fase: 'Funded' as const, tamanoCentavos: 5_000_000 };
    const v = { sinOrigen: new Set(['G']), cuentas: [...datos.cuentas, vida('G', { programa: FUNDED, primeraVezAt: '2026-12-15T12:00:00Z' }), vida('P', { pasoA: 'X' }), vida('T', { primeraVezAt: '2026-12-16T12:00:00Z' })] };
    const viene = (evaluacion: string, cuenta = 'G') => ({ tipo: 'viene_de' as const, cuenta, evaluacion });
    expect(error({ tipo: 'precio', cuenta: 'G', centavos: 100, billetera: null }, v)).toMatch(/no lleva precio/);
    expect(revisar([{ tipo: 'ya_la_tenia', cuenta: 'G' }], v)).toMatchObject({ errores: [], decisiones: [{ clave: 'heredada:G' }] });
    expect(revisar([viene('A')], v)).toMatchObject({ errores: [], anular: ['pase:A'], decisiones: [{ clave: 'pase:A', solucion: 'indicar_cuenta_funded', datos: { funded: 'G' } }] });
    expect(error(viene('A', 'A'), v)).toMatch(/ya tiene su origen/);
    expect([error(viene('F'), v), error(viene('G'), v), error(viene('NO'), v)]).toEqual([1, 2, 3].map(() => expect.stringMatching(/no es una evaluación tuya/)));
    expect([error(viene('P'), v), error(viene('B'), v), error(viene('T'), v)]).toEqual([/ya figura como pasada/, /quemada/, /después/].map((x) => expect.stringMatching(x)));
    expect(error(viene('A'), { ...v, periodosCerrados: new Set(['2026-12']) })).toMatch(/ya está cerrado/);
    const unida = { ...v, decisiones: [{ clave: 'pase:A', solucion: 'indicar_cuenta_funded' as const, datos: { funded: 'G' }, motivo: 'x' }] };
    expect(revisar([{ tipo: 'deshacer', clave: 'pase:A' }], unida).errores).toEqual([]);
    expect(error({ tipo: 'deshacer', clave: 'pase:A' }, { ...unida, periodosCerrados: new Set(['2026-12']) })).toMatch(/ya está cerrado/);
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
    for (const c of [{ tipo: 'precio', cuenta: 'A', centavos: 1, billetera: 'personal' }, { tipo: 'payout', clave: PAYOUT, recibidoCentavos: 1, ...LLEGO }, { tipo: 'quemada', cuenta: 'A' }] as CambioDeCuenta[])
      expect(error(c, cerrado)).toMatch(/2026-12 ya está cerrado/);
    expect(revisar([{ tipo: 'quemada', cuenta: 'A' }, { tipo: 'quemada', cuenta: 'A' }]).errores).toEqual(['Hay dos cambios para lo mismo.']);
  });
});
