import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { migrar } from '../../DataBase/migrar';
import { COOKIE_DE_SESION } from '../../Middlewares/sesion';
import { insertarSesion } from '../../Models/Usuarios/MD_TB_Usuarios';
import { hashSecreto } from '../../Security/secretos';

// Necesita una base de prueba vacía: TEST_DATABASE_URL (el servidor la usa como DATABASE_URL).
const url = process.env.TEST_DATABASE_URL;
if (url) process.env.DATABASE_URL = url;
const { db } = await import('../../DataBase/db');
const { app } = await import('../../app');

const [U, OTRO] = ['11111111-1111-1111-1111-111111111111', '33333333-3333-3333-3333-333333333333'];

describe.skipIf(!url)('Un trader nuevo: identidades, instalador y punto de partida', () => {
  let base = '';
  let server: ReturnType<typeof app.listen>;
  const llamar = (ruta: string, body?: unknown, h: Record<string, string> = { cookie: `${COOKIE_DE_SESION}=prueba` }) =>
    fetch(`${base}/api${ruta}`, { method: body ? 'POST' : 'GET', headers: { 'Content-Type': 'application/json', ...h }, body: body ? JSON.stringify(body) : undefined });
  const pedir = async (ruta: string, body?: unknown, h?: Record<string, string>) => { const r = await llamar(ruta, body, h); return { status: r.status, ...await r.json() }; };
  const ajena = { cookie: `${COOKIE_DE_SESION}=ajena` };
  const cambiar = (cambio: unknown, h?: Record<string, string>) => pedir('/identidades/cambios', { cambios: [cambio] }, h);
  const personas = async () => (await pedir('/identidades')).personas;
  const ninja = '/integrations/ninjatrader';
  /** Instala el conector con un código y manda un inventario, como lo hace una PC. */
  const instalar = async (codigo: string, cuentas: [string, number][]) => {
    const { accessToken } = await pedir(`${ninja}/pair`, { code: codigo, connectorVersion: '0.19' }, {});
    const h = { authorization: `Bearer ${accessToken}` };
    const r = await pedir(`${ninja}/ingest`, { kind: 'inventory_snapshot', eventId: `inv-${codigo}-${cuentas.length}`, observedAt: new Date().toISOString(), accounts: cuentas.map(([accountName, v]) => ({ accountName, connectionName: 'X', connectionStatus: 'Connected', providerName: 'P', cashValue: v, netLiquidation: v, totalCashBalance: 0, realizedProfitLoss: 0, unrealizedProfitLoss: 0 })) }, h);
    expect(r).toMatchObject({ status: 202 });
    return h;
  };
  const codigoPara = async (identidad: string | null) => (await pedir('/instalador', { identidad })).codigo as string;

  beforeAll(async () => {
    await db().query('drop schema public cascade; create schema public;');
    await migrar(db());
    for (const [id, sesion] of [[U, 'prueba'], [OTRO, 'ajena']]) {
      await db().query(`insert into usuarios (id, email, nombre, rol, estado) values ($1, $2, 'T', 'trader', 'activo')`, [id, `${sesion}@x`]);
      await insertarSesion(db(), hashSecreto(sesion), id, '2100-01-01');
    }
    server = app.listen(0);
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(async () => { server.close(); await db().end(); });

  it('crea y renombra identidades, sin repetir nombres y solo las propias', async () => {
    expect(await personas()).toEqual([{ identidad: null, cuentasVivas: 0, conectores: [] }]);
    expect(await cambiar({ tipo: 'crear', nombre: ' Alanis ' })).toMatchObject({ status: 200 });
    expect(await cambiar({ tipo: 'crear', nombre: 'alanis' })).toMatchObject({ status: 422, mensaje: 'Ya tenés una identidad alanis.' });
    const { id } = (await personas())[1].identidad;
    expect(await cambiar({ tipo: 'renombrar', identidad: id, nombre: 'Alanis Santana' })).toMatchObject({ status: 200 });
    for (const cambio of [{ tipo: 'renombrar', identidad: id, nombre: 'X' }, { tipo: 'eliminar', identidad: id }]) expect(await cambiar(cambio, ajena)).toMatchObject({ status: 422, code: 'CAMBIO_INVALIDO' });
    expect(await pedir('/instalador', { identidad: id }, ajena)).toMatchObject({ status: 422, code: 'IDENTIDAD_INVALIDA' });
    for (const malo of [{ tipo: 'crear', nombre: 'x'.repeat(61) }, { tipo: 'eliminar', identidad: 'x' }, null]) expect((await cambiar(malo)).code).toBe('PEDIDO_INVALIDO');
  });

  it('el enlace baja el instalador con el código en el nombre, sin sesión, y deja de servir al usarse', async () => {
    const codigo = await codigoPara((await personas())[1].identidad.id);
    for (let i = 0; i < 2; i += 1) {
      const r = await llamar(`/instalador/${codigo}`, undefined, {});
      expect([r.status, r.headers.get('content-disposition')]).toEqual([200, `attachment; filename="NODAL-Conector-V2-ENLACE-${codigo}.exe"`]);
      expect(Buffer.from(await r.arrayBuffer()).subarray(0, 2).toString()).toBe('MZ');
    }
    // El instalador lee el código del nombre: tiene que cumplir su patrón.
    expect(codigo).toMatch(/^[A-HJ-NP-Z2-9]{8}$/);
    await instalar(codigo, [['LFE05098109210050', 50_000]]);
    expect((await personas())[1]).toMatchObject({ identidad: { nombre: 'Alanis Santana' }, cuentasVivas: 1, conectores: [{ enLinea: true, version: '0.19' }] });
    expect((await llamar(`/instalador/${codigo}`, undefined, {})).status).toBe(404);
    expect((await llamar('/instalador/AAAAAAAA', undefined, {})).status).toBe(404);
    expect((await pedir('/instalador', { identidad: null }, {})).status).toBe(401);
  });

  it('el punto de partida espera al broker, guarda todo junto y se hace una sola vez', async () => {
    const partida = { arrastreCentavos: 250_000, billeteras: [{ nombre: 'Metamask', saldoCentavos: 155_472 }] };
    expect(await pedir('/punto-de-partida', partida)).toMatchObject({ status: 422, code: 'CAMBIO_INVALIDO' });
    await instalar(await codigoPara(null), [['2234971', 10_000]]);
    expect(await pedir('/punto-de-partida')).toMatchObject({ partidaAt: null, brokerCentavos: 1_000_000, broker: [{ cuenta: '2234971' }], cuentas: [{ cuenta: 'LFE05098109210050', identidad: { nombre: 'Alanis Santana' } }] });
    const repetida = { ...partida, billeteras: [...partida.billeteras, { nombre: 'metamask', saldoCentavos: 0 }] };
    expect(await pedir('/punto-de-partida', repetida)).toMatchObject({ status: 422, mensaje: 'Ya tenés una billetera metamask.' });
    expect((await pedir('/punto-de-partida')).partidaAt).toBeNull();
    expect(await pedir('/punto-de-partida', partida)).toMatchObject({ status: 201 });
    expect(await pedir('/punto-de-partida', partida)).toMatchObject({ status: 422, mensaje: 'Ya hiciste tu punto de partida.' });
    const periodo = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Argentina/Buenos_Aires' }).format(new Date()).slice(0, 7);
    expect(await pedir(`/contabilidad?periodo=${periodo}`)).toMatchObject({ arrastreDePartidaCentavos: 250_000, billeteras: [{ nombre: 'Metamask', saldoCentavos: 155_472 }], plata: { final: 1_155_472, capital: 1_155_472 }, ganancia: { realizadaCentavos: 0, arrastreHeredadoCentavos: 250_000 } });
    expect(await pedir('/punto-de-partida/arrastre', { arrastreCentavos: 300_000 })).toMatchObject({ status: 200 });
    expect((await pedir(`/contabilidad?periodo=${periodo}`)).arrastreDePartidaCentavos).toBe(300_000);
    for (const malo of [{}, { arrastreCentavos: 1.5, billeteras: [] }, { arrastreCentavos: 1, billeteras: [{ nombre: '', saldoCentavos: 1 }] }, { arrastreCentavos: 1, billeteras: [null] }]) expect((await pedir('/punto-de-partida', malo)).code).toBe('PEDIDO_INVALIDO');
  });

  it('una cuenta que ya tenía y apareció después no pide precio', async () => {
    await instalar(await codigoPara(null), [['2234971', 10_000], ['LFE05098109210051', 50_700]]);
    const ver = async () => (await pedir('/cuentas')).cuentas.find((c: { cuenta: string }) => c.cuenta.endsWith('051'));
    expect(await ver()).toMatchObject({ faltaPrecio: true, llevaPrecio: true, yaLaTenia: null });
    expect(await pedir('/cuentas/cambios', { cambios: [{ tipo: 'ya_la_tenia', cuenta: 'LFE05098109210051' }] })).toMatchObject({ status: 200 });
    expect(await ver()).toMatchObject({ faltaPrecio: false, llevaPrecio: false, yaLaTenia: 'heredada:LFE05098109210051' });
    await pedir('/cuentas/cambios', { cambios: [{ tipo: 'deshacer', clave: 'heredada:LFE05098109210051' }] });
    expect(await ver()).toMatchObject({ faltaPrecio: true });
  });

  it('una identidad con cuentas vivas no se elimina; al eliminarla, su PC y sus enlaces dejan de servir', async () => {
    expect(await cambiar({ tipo: 'eliminar', identidad: (await personas())[1].identidad.id })).toMatchObject({ status: 422, mensaje: 'Alanis Santana todavía tiene 1 cuenta viva.' });
    await cambiar({ tipo: 'crear', nombre: 'Jesús' });
    const { id } = (await personas())[2].identidad;
    const h = await instalar(await codigoPara(id), []);
    const sinUsar = await codigoPara(id);
    expect(await cambiar({ tipo: 'eliminar', identidad: id })).toMatchObject({ status: 200 });
    expect((await personas()).map((p: { identidad: { nombre: string } | null }) => p.identidad?.nombre)).toEqual([undefined, 'Alanis Santana']);
    expect((await llamar(`/instalador/${sinUsar}`, undefined, {})).status).toBe(404);
    expect((await pedir(`${ninja}/pair`, { code: sinUsar, connectorVersion: '0.19' }, {})).status).toBe(401);
    expect((await pedir(`${ninja}/heartbeat`, { connectorVersion: '0.19' }, h)).status).toBe(401);
    expect(await cambiar({ tipo: 'crear', nombre: 'Jesús' })).toMatchObject({ status: 200 });
  });
});
