import { describe, expect, it } from 'vitest';
import { pisosPorEtapa } from '../Cuentas/pisos-por-etapa';
import { corregirPuntoDePartida, revisarPuntoDePartida, type CuentaCargada, type CuentaParaDeclarar } from './revisar-punto-de-partida';

const AHORA = new Date('2026-12-30T15:00:00.000Z');
const PRIMERA = '2026-12-01T03:00:00.000Z';
const lucid = { codigoEmpresa: 'LUCID', producto: 'Flex', fase: 'Funded' as const, saldoInicialCentavos: 5_000_000 };
const sabe = (cuenta: string, saldo: number, v: Partial<CuentaParaDeclarar> = {}): CuentaParaDeclarar => ({ cuenta, abierta: true, puedeSerPrimera: saldo === 5_000_000, planes: [{ plan: null, pisos: pisosPorEtapa(lucid, saldo) }],
  hoy: { etapa: null, pisoCentavos: null }, declarada: null, impedimento: null, ...v });
const carga = (cuenta: string, v: Partial<CuentaCargada> = {}): CuentaCargada => ({ cuenta, arrastreCentavos: 95_830, etapa: 2, pisoCentavos: null, plan: null, aMano: null, ...v });
const estado = { partida: null, broker: [{ saldoCentavos: 1_000_000 }], vistas: ['2026-12-30T14:00:00.000Z'], obligatorias: ['A'], conocidas: new Map([['A', sabe('A', 5_030_450)]]) };
const hacer = (cuentas: CuentaCargada[], v: Partial<typeof estado> | object = {}) => revisarPuntoDePartida({ cuentas, billeteras: [] }, { ...estado, ...v }, AHORA);
const declaradas = (r: ReturnType<typeof hacer>) => (r as unknown as { datos: { declaradas: unknown[] } }).datos.declaradas;

describe('punto de partida', () => {
  it('guarda cada cuenta con su flotante, su etapa y su piso; sin cuentas prop también se puede', () => {
    expect(hacer([carga('A')])).toMatchObject({ solucion: 'confirmar_punto_de_partida', datos: { at: AHORA.toISOString(), declaradas: [{ cuenta: 'A', arrastreCentavos: 95_830, at: AHORA.toISOString(), etapa: 2, pisoCentavos: 4_830_450 }] } });
    expect(hacer([], { obligatorias: [] })).toMatchObject({ datos: { declaradas: [] } });
  });
  it('no deja afuera ninguna de las que se ven, ni repetidas ni desconocidas', () => {
    expect(hacer([])).toMatch(/Falta completar A/);
    expect(hacer([carga('A'), carga('A')])).toMatch(/repetida/);
    expect(hacer([carga('A'), carga('Z')])).toMatch(/no reconoce Z/);
    expect(hacer([carga('A')], { conocidas: new Map([['A', sabe('A', 1, { impedimento: 'A ya estaba cerrada.' })]]) })).toBe('A ya estaba cerrada.');
  });
  it('desde la tercera etapa pide el piso de la firma, y tiene que ser posible', () => {
    expect(hacer([carga('A', { etapa: 5 })])).toMatch(/Copiá de la firma/);
    expect(hacer([carga('A', { etapa: 5, pisoCentavos: 4_799_999 })])).toMatch(/entre US\$ 48\.000,00 y US\$ 50\.100,00/);
    expect(declaradas(hacer([carga('A', { etapa: 5, pisoCentavos: 4_950_000 })]))).toMatchObject([{ etapa: 5, pisoCentavos: 4_950_000 }]);
    // Si se puede calcular, lo que mande la pantalla no importa.
    expect(declaradas(hacer([carga('A', { pisoCentavos: 1 })]))).toMatchObject([{ pisoCentavos: 4_830_450 }]);
  });
  it('rechaza una etapa que no puede ser, un flotante con signo y un plan sin elegir', () => {
    expect(hacer([carga('A', { etapa: 1 })])).toMatch(/ya operó/);
    for (const etapa of [null, 0, 201]) expect(hacer([carga('A', { etapa })])).toMatch(/Elegí la etapa/);
    expect(hacer([carga('A', { arrastreCentavos: -1 })])).toMatch(/sin signo/);
    const ftmo = new Map([['A', sabe('A', 5_030_450, { planes: (['Growth', 'Pro'] as const).map((plan) => ({ plan, pisos: pisosPorEtapa({ ...lucid, codigoEmpresa: 'FTMO', producto: plan }, 5_030_450) })) })]]);
    expect(hacer([carga('A')], { conocidas: ftmo })).toMatch(/Growth o Pro/);
    expect(declaradas(hacer([carga('A', { plan: 'Pro' })], { conocidas: ftmo }))).toMatchObject([{ plan: 'Pro', pisoCentavos: 4_730_450 }]);
  });
  it('con el reloj de una PC adelantado, lo que ya se veía sigue siendo de antes; con uno disparatado, no se corre', () => {
    const at = (v: string) => (hacer([carga('A')], { vistas: [v] }) as { datos: { at: string } }).datos.at;
    expect(at('2026-12-30T15:04:00.000Z')).toBe('2026-12-30T15:04:00.000Z');
    expect(at('2027-02-01T00:00:00.000Z')).toBe(AHORA.toISOString());
  });
  it('se hace una sola vez y con el saldo del broker a la vista', () => {
    expect(hacer([carga('A')], { partida: { at: PRIMERA, cuentas: [] } })).toMatch(/Ya hiciste/);
    for (const broker of [[], [{ saldoCentavos: null }]]) expect(hacer([carga('A')], { broker })).toMatch(/saldo de tu broker/);
  });
});

describe('corregir el punto de partida', () => {
  const previa = { cuenta: 'A', arrastreCentavos: 1, at: PRIMERA, etapa: 2, pisoCentavos: 4_800_000 };
  const conocidas = new Map([['A', sabe('A', 5_030_450, { declarada: previa, hoy: { etapa: 4, pisoCentavos: 4_900_000 } })], ['Q', sabe('Q', 4_790_000, { abierta: false })]]);
  const corregir = (cuentas: CuentaCargada[], v = {}) => corregirPuntoDePartida(cuentas, { partida: { at: PRIMERA, cuentas: [previa] }, hayMesesCerrados: false, conocidas, obligatorias: ['A'], ...v }, AHORA);
  const igual = carga('A', { arrastreCentavos: 500, etapa: 4, pisoCentavos: 4_900_000 });

  it('no mueve el momento; si la etapa y el piso siguen igual, conserva desde cuándo valen', () => {
    expect(corregir([igual])).toMatchObject({ datos: { at: PRIMERA, declaradas: [{ ...previa, arrastreCentavos: 500 }] } });
    expect(corregir([{ ...igual, pisoCentavos: 4_950_000 }])).toMatchObject({ datos: { at: PRIMERA, declaradas: [{ at: AHORA.toISOString(), etapa: 4, pisoCentavos: 4_950_000 }] } });
  });
  it('de una que ya se cerró solo importa su flotante', () => {
    expect(corregir([igual, carga('Q', { etapa: null })])).toMatchObject({ datos: { declaradas: [{}, { cuenta: 'Q', arrastreCentavos: 95_830, etapa: null, pisoCentavos: null }] } });
  });
  it('sin punto de partida o con meses cerrados no se puede', () => {
    expect(corregir([igual], { partida: null })).toMatch(/Primero/);
    expect(corregir([igual], { hayMesesCerrados: true })).toMatch(/cerrados/);
    expect(corregir([])).toMatch(/Falta completar A/);
  });
});
