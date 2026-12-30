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
    const alanis = { cuenta: 'LFE05098109210050', arrastreCentavos: 250_000, etapa: 1, pisoCentavos: null, plan: null, aMano: null };
    const partida = { cuentas: [alanis], billeteras: [{ nombre: 'Metamask', saldoCentavos: 155_472 }] };
    expect(await pedir('/punto-de-partida', partida)).toMatchObject({ status: 422, code: 'CAMBIO_INVALIDO' });
    await instalar(await codigoPara(null), [['2234971', 10_000]]);
    expect(await pedir('/punto-de-partida')).toMatchObject({ partidaAt: null, brokerCentavos: 1_000_000, broker: [{ cuenta: '2234971' }], cuentas: [{ cuenta: 'LFE05098109210050', identidad: { nombre: 'Alanis Santana' }, etapa: 1, puedeSerPrimera: true, sePuedeQuitar: false, planes: [{ plan: null, exactos: { 1: 4_800_000, 2: 4_800_000 }, otras: null }] }] });
    expect(await pedir('/punto-de-partida', { ...partida, cuentas: [] })).toMatchObject({ status: 422, mensaje: expect.stringMatching(/Falta completar/) });
    const repetida = { ...partida, billeteras: [...partida.billeteras, { nombre: 'metamask', saldoCentavos: 0 }] };
    expect(await pedir('/punto-de-partida', repetida)).toMatchObject({ status: 422, mensaje: 'Ya tenés una billetera metamask.' });
    expect((await pedir('/punto-de-partida')).partidaAt).toBeNull();
    expect(await pedir('/punto-de-partida', partida)).toMatchObject({ status: 201 });
    expect(await pedir('/punto-de-partida', partida)).toMatchObject({ status: 422, mensaje: 'Ya hiciste tu punto de partida.' });
    const periodo = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Argentina/Buenos_Aires' }).format(new Date()).slice(0, 7);
    expect(await pedir(`/contabilidad?periodo=${periodo}`)).toMatchObject({ arrastreDePartidaCentavos: 250_000, billeteras: [{ nombre: 'Metamask', saldoCentavos: 155_472 }], plata: { final: 1_155_472, capital: 1_155_472 }, ganancia: { realizadaCentavos: 0, abiertoCentavos: -250_000 } });
    expect(await pedir('/punto-de-partida/cuentas', { cuentas: [{ ...alanis, arrastreCentavos: 300_000 }] })).toMatchObject({ status: 200 });
    expect((await pedir(`/contabilidad?periodo=${periodo}`)).arrastreDePartidaCentavos).toBe(300_000);
    for (const malo of [{}, { cuentas: [{ ...alanis, arrastreCentavos: 1.5 }], billeteras: [] }, { cuentas: [{ ...alanis, aMano: { saldoCentavos: 0, identidad: null } }], billeteras: [] }, { cuentas: [], billeteras: [{ nombre: '', saldoCentavos: 1 }] }, { cuentas: [null], billeteras: [] }]) expect((await pedir('/punto-de-partida', malo)).code).toBe('PEDIDO_INVALIDO');
  });

  it('una cuenta que ya tenía y apareció después se suma al punto de partida, no pide precio y se puede quitar', async () => {
    await instalar(await codigoPara(null), [['2234971', 10_000], ['LFE05098109210051', 50_700]]);
    const ver = async () => (await pedir('/cuentas')).cuentas.find((c: { cuenta: string }) => c.cuenta.endsWith('051'));
    const declaradas = async () => (await pedir('/punto-de-partida')).cuentas.map((c: { cuenta: string; etapa: number; arrastreCentavos: number }) => ({ cuenta: c.cuenta, arrastreCentavos: c.arrastreCentavos, etapa: c.etapa, pisoCentavos: null, plan: null, aMano: null }));
    expect(await ver()).toMatchObject({ faltaPrecio: true, llevaPrecio: true, faltaConfirmar: 'piso' });
    expect((await pedir('/punto-de-partida')).candidatas).toMatchObject([{ cuenta: 'LFE05098109210051', arrastreCentavos: null, sePuedeQuitar: true }]);
    const previas = await declaradas();
    expect(await pedir('/punto-de-partida/cuentas', { cuentas: [...previas, { ...previas[0], cuenta: 'LFE05098109210051', arrastreCentavos: 40_000, etapa: 2 }] })).toMatchObject({ status: 200 });
    expect(await ver()).toMatchObject({ faltaPrecio: false, llevaPrecio: false, faltaConfirmar: null, etapa: 2, pisoCentavos: 4_870_000, arrastreCentavos: -40_000 });
    await pedir('/punto-de-partida/cuentas', { cuentas: previas });
    expect(await ver()).toMatchObject({ faltaPrecio: true });
  });

  it('una cuenta con la PC apagada se agrega a mano; cuando Ninja la muestra, es la misma', async () => {
    const alanis = (await personas())[1].identidad.id;
    const buscar = (numero: string, saldo = 5_030_000, identidad = alanis) => pedir(`/punto-de-partida/cuenta?numero=${numero}&saldo=${saldo}&identidad=${identidad}`);
    expect(await buscar('lff05098109210060')).toMatchObject({ status: 200, cuenta: { cuenta: 'LFF05098109210060', fase: 'Funded', seVe: false, identidad: { nombre: 'Alanis Santana' }, planes: [{ exactos: { 2: 4_830_000 }, otras: null }] } });
    expect(await buscar('XYZ1')).toMatchObject({ status: 422, mensaje: expect.stringMatching(/no reconoce XYZ1/) });
    expect(await buscar('LFF05098109210060', 0)).toMatchObject({ status: 422 });
    expect(await buscar('LFF05098109210060', 1, U)).toMatchObject({ status: 422, mensaje: expect.stringMatching(/identidad/) });
    const { cuentas } = await pedir('/punto-de-partida');
    const previas = cuentas.map((c: { cuenta: string; etapa: number; arrastreCentavos: number }) => ({ cuenta: c.cuenta, arrastreCentavos: c.arrastreCentavos, etapa: c.etapa, pisoCentavos: null, plan: null, aMano: null }));
    const nueva = { cuenta: 'LFF05098109210060', arrastreCentavos: 95_830, etapa: 5, pisoCentavos: 4_950_000, plan: null, aMano: { saldoCentavos: 5_030_000, identidad: alanis } };
    expect(await pedir('/punto-de-partida/cuentas', { cuentas: [...previas, { ...nueva, aMano: { ...nueva.aMano, identidad: U } }] })).toMatchObject({ status: 422 });
    expect(await pedir('/punto-de-partida/cuentas', { cuentas: [...previas, nueva] })).toMatchObject({ status: 200 });
    const ver = async () => (await pedir('/cuentas')).cuentas.find((c: { cuenta: string }) => c.cuenta.endsWith('060'));
    const esperada = { estado: 'viva', identidad: { nombre: 'Alanis Santana' }, etapa: 5, pisoCentavos: 4_950_000, faltaConfirmar: null, sinOrigen: false, arrastreCentavos: -95_830 };
    expect(await ver()).toMatchObject({ ...esperada, saldoCentavos: 5_030_000 });
    await instalar(await codigoPara(alanis), [['LFE05098109210050', 50_000], ['LFF05098109210060', 50_310]]);
    expect(await ver()).toMatchObject({ ...esperada, saldoCentavos: 5_031_000 });
    expect((await pedir('/punto-de-partida')).cuentas.find((c: { cuenta: string }) => c.cuenta.endsWith('060'))).toMatchObject({ seVe: true, sePuedeQuitar: true });
    await pedir('/punto-de-partida/cuentas', { cuentas: previas });
  });

  it('una identidad con cuentas vivas no se elimina; al eliminarla, su PC y sus enlaces dejan de servir', async () => {
    expect(await cambiar({ tipo: 'eliminar', identidad: (await personas())[1].identidad.id })).toMatchObject({ status: 422, mensaje: 'Alanis Santana todavía tiene 2 cuentas vivas. Decí qué pasó con ellas en Cuentas prop.' });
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

  it('inactiva sigue mandando datos; finalizada corta su PC y pide que no queden cuentas vivas', async () => {
    const buscar = async (nombre: string) => (await personas()).find((p: { identidad: { nombre: string } | null }) => p.identidad?.nombre === nombre);
    await cambiar({ tipo: 'crear', nombre: 'Leandro' });
    const { id } = (await buscar('Leandro')).identidad;
    const h = await instalar(await codigoPara(id), []);
    const poner = (identidad: string, estado: string, de?: Record<string, string>) => cambiar({ tipo: 'estado', identidad, estado }, de);
    const late = async () => (await pedir(`${ninja}/heartbeat`, { connectorVersion: '0.19' }, h)).status;
    expect(await poner(id, 'inactiva', ajena)).toMatchObject({ status: 422 });
    expect(await poner(id, 'inactiva')).toMatchObject({ status: 200 });
    expect((await personas()).at(-1).identidad).toMatchObject({ nombre: 'Leandro', estado: 'inactiva' });
    expect(await late()).toBe(202);
    const alanis = (await buscar('Alanis Santana')).identidad.id;
    for (const estado of ['finalizada', 'live']) expect(await poner(alanis, estado)).toMatchObject({ status: 422 });
    expect(await poner(alanis, 'inactiva')).toMatchObject({ status: 200 });
    expect(await poner(id, 'finalizada')).toMatchObject({ status: 200 });
    expect(await late()).toBe(401);
    expect(await pedir('/instalador', { identidad: id })).toMatchObject({ status: 422, code: 'IDENTIDAD_INVALIDA' });
    expect(await poner(id, 'activa')).toMatchObject({ status: 200 });
    expect(await codigoPara(id)).toMatch(/^.{8}$/);
    expect((await poner(id, 'otro')).code).toBe('PEDIDO_INVALIDO');
  });

  it('al pasar a Live su última cuenta viva, la identidad queda pasada a Live y su PC no manda más datos', async () => {
    await cambiar({ tipo: 'crear', nombre: 'Nora' });
    const nora = async () => (await personas()).find((p: { identidad: { nombre: string } | null }) => p.identidad?.nombre === 'Nora');
    const [F1, F2] = ['LFF05098109210061', 'LFF05098109210062'];
    const h = await instalar(await codigoPara((await nora()).identidad.id), [[F1, 50_000], [F2, 50_000]]);
    const live = (cuenta: string) => pedir('/cuentas/cambios', { cambios: [{ tipo: 'paso_a_live', cuenta }] });
    expect(await live(F1)).toMatchObject({ status: 200 });
    expect(await nora()).toMatchObject({ identidad: { estado: 'activa' }, cuentasVivas: 1 });
    expect(await live(F2)).toMatchObject({ status: 200 });
    expect(await nora()).toMatchObject({ identidad: { estado: 'live' }, cuentasVivas: 0 });
    expect((await pedir(`${ninja}/heartbeat`, { connectorVersion: '0.19' }, h)).status).toBe(401);
    const dia = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Argentina/Buenos_Aires' }).format(new Date());
    expect(await pedir('/cuentas/cambios', { cambios: [{ tipo: 'payout_manual', cuenta: F1, recibidoCentavos: 450_000, billetera: null, dia }] })).toMatchObject({ status: 200 });
  });
});
