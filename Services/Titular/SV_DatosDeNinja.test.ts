import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { migrar } from '../../DataBase/migrar';
import { insertarEventos } from '../../Models/Ninja/MD_TB_NinjaEventos';
import { insertarInventarios } from '../../Models/Ninja/MD_TB_NinjaInventarios';
import { evento, trade } from '../../pruebas/ninja';

// Necesita una base de prueba vacía: TEST_DATABASE_URL (la usan los servicios como DATABASE_URL).
const url = process.env.TEST_DATABASE_URL;
if (url) process.env.DATABASE_URL = url;
const { db } = await import('../../DataBase/db');
const { datosDeNinja } = await import('./SV_DatosDeNinja');

const [U, PC1, PC2] = ['11111111-1111-1111-1111-111111111111', '22222222-2222-2222-2222-222222222222', '33333333-3333-3333-3333-333333333333'];
const [A, B] = ['LFE05096653910126', 'LFE05096653910127'];
const saldo = (cuenta: string, at: string, v: number) => evento(PC1, cuenta, 'balance', at, { cashValue: v, netLiquidation: v, unrealizedProfitLoss: 0, realizedProfitLoss: 0 });
let n = 0;
const inventario = (pc: string, at: string, saldos: Record<string, number>, conexion = 'Lucid') => ({ conector_id: pc, event_id: `i${++n}`, observado_at: at,
  cuentas: Object.entries(saldos).map(([accountName, cashValue]) => ({ accountName, connectionName: conexion, cashValue })) });

/** Lo mismo, leído desde cero por un proceso recién arrancado. */
async function desdeCero(ahora?: Date) {
  vi.resetModules();
  const nuevo = await import('./SV_DatosDeNinja');
  return nuevo.datosDeNinja(db(), U, ahora);
}
const simple = (d: Awaited<ReturnType<typeof datosDeNinja>>) => ({ cuentas: Object.fromEntries([...d.cuentas].sort()), vistas: [...d.vistas].sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b))) });
const iguales = async (ahora?: Date) => { const memoria = simple(await datosDeNinja(db(), U, ahora)); expect(memoria).toEqual(simple(await desdeCero(ahora))); return memoria; };
/** Adelanta el reloj sin tocar los temporizadores de la base. */
const pasan = (ms: number) => { const real = Date.now(); vi.spyOn(Date, 'now').mockReturnValue(real + ms); };

describe.skipIf(!url)('datosDeNinja: la memoria siempre dice lo mismo que leer todo de nuevo', () => {
  beforeAll(async () => {
    await db().query('drop schema public cascade; create schema public;');
    await migrar(db());
    await db().query(`insert into usuarios (id, email, nombre, rol) values ('${U}', 't@x', 'T', 'trader')`);
    await db().query(`insert into conectores (id, usuario_id) values ('${PC1}', '${U}'), ('${PC2}', '${U}')`);
    await insertarEventos(db(), [...trade(PC1, A, '2026-12-10', '14:00', 'Long', 50_000, 50_500), ...trade(PC1, B, '2026-12-10', '14:00', 'Long', 50_000, 49_500)]);
    await insertarInventarios(db(), [inventario(PC1, '2026-12-10T12:00:00.000Z', { [A]: 50_000, [B]: 0 })]);
  });
  afterEach(() => vi.restoreAllMocks());
  afterAll(() => db().end());

  it('sin novedades no vuelve a leer ningún evento', async () => {
    await datosDeNinja(db(), U);
    const consultas = vi.spyOn(db(), 'query');
    await datosDeNinja(db(), U);
    expect(consultas.mock.calls.some(([sql]) => String(sql).includes('e.payload'))).toBe(false);
  });

  it('trades, saldos e inventarios nuevos aparecen en el pedido siguiente, y una sola vez', async () => {
    await insertarEventos(db(), trade(PC1, A, '2026-12-11', '14:00', 'Long', 50_500, 51_000));
    await insertarInventarios(db(), [inventario(PC1, '2026-12-11T12:00:00.000Z', { [A]: 50_500, [B]: 49_500 }, 'Lucid nueva'), inventario(PC2, '2026-12-11T13:00:00.000Z', { [A]: 50_500 })]);
    const d = await iguales();
    expect(d.cuentas[A].trades).toHaveLength(2);
    expect(d.vistas.find((v) => v.cuenta === A && v.conector_id === PC1)).toMatchObject({ veces: 2, conexion: 'Lucid nueva' });
    // Ya firmes, dejan de contarse aparte: el total no cambia, tampoco al repetir.
    pasan(11_000); await iguales();
    pasan(22_000); expect((await iguales()).vistas).toEqual(d.vistas);
  });

  it('lo que llega tarde, con fecha vieja, queda en su lugar', async () => {
    await insertarEventos(db(), trade(PC2, A, '2026-12-09', '14:00', 'Short', 49_900, 50_000));
    await insertarInventarios(db(), [inventario(PC1, '2026-12-08T12:00:00.000Z', { [A]: 49_900 }, 'Lucid vieja')]);
    const d = await iguales();
    expect(d.cuentas[A].trades.map((t) => t.abiertoAt.slice(0, 10))).toEqual(['2026-12-09', '2026-12-10', '2026-12-11']);
    expect(d.vistas.find((v) => v.cuenta === A && v.conector_id === PC1 && v.at.startsWith('2026-12-08'))).toMatchObject({ saldo: 49_900, conexion: 'Lucid nueva' });
  });

  it('un evento que se guarda después que otro con id mayor no se pierde', async () => {
    const lento = await db().connect();
    await lento.query('begin');
    await insertarEventos(lento, trade(PC1, B, '2026-12-12', '14:00', 'Long', 49_500, 49_600)); // toma los ids, sin confirmar
    await insertarInventarios(lento, [inventario(PC1, '2026-12-12T12:00:00.000Z', { [B]: 49_500 })]);
    await insertarEventos(db(), [saldo(A, '2026-12-12T15:00:00.000Z', 51_000)]);
    await insertarInventarios(db(), [inventario(PC2, '2026-12-12T13:00:00.000Z', { [A]: 51_000 })]);
    expect((await datosDeNinja(db(), U)).cuentas.get(B)!.trades).toHaveLength(1);
    await datosDeNinja(db(), U); // otro pedido, con el guardado todavía en curso
    await lento.query('commit');
    lento.release();
    pasan(11_000);
    expect((await iguales()).cuentas[B].trades).toHaveLength(2);
    pasan(22_000); await iguales();
  });

  it('un trade abierto se cierra solo con el paso del tiempo, sin eventos nuevos', async () => {
    const abre = trade(PC1, B, '2026-12-15', '14:00', 'Long', 49_600, 49_700);
    await insertarEventos(db(), abre);
    const estado = async (at: string) => (await iguales(new Date(at))).cuentas[B].trades.at(-1)!.estado;
    expect(await estado('2026-12-15T14:05:04.000Z')).toBe('settling');
    expect(await estado('2026-12-15T14:06:00.000Z')).toBe('closed');
  });

  it('pedidos a la vez no se pisan, y un error de la base no deja la memoria a medias', async () => {
    await insertarEventos(db(), trade(PC1, A, '2026-12-16', '14:00', 'Long', 51_000, 51_100));
    const [x, y] = await Promise.all([datosDeNinja(db(), U), datosDeNinja(db(), U)]);
    expect(simple(x)).toEqual(simple(y));
    await insertarEventos(db(), trade(PC1, A, '2026-12-17', '14:00', 'Long', 51_100, 51_200));
    vi.spyOn(db(), 'query').mockRejectedValueOnce(new Error('sin conexión') as never);
    await expect(datosDeNinja(db(), U)).rejects.toThrow('sin conexión');
    vi.restoreAllMocks();
    await iguales();
  });

  it('si una PC cambia de identidad, sus cuentas cambian con ella', async () => {
    await db().query(`insert into identidades (id, usuario_id, nombre) values ('44444444-4444-4444-4444-444444444444', '${U}', 'Alanis')`);
    await db().query(`update conectores set identidad_id = '44444444-4444-4444-4444-444444444444' where id = '${PC2}'`);
    expect((await iguales()).vistas.filter((v) => v.conector_id === PC2).every((v) => v.de.startsWith('4444'))).toBe(true);
  });
});
