import { randomUUID } from 'node:crypto';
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
const { VERSION_MIMICAL } = await import('../../Services/Mimical/SV_Mimical');

const [U, OTRO, ALANIS] = ['11111111-1111-1111-1111-111111111111', '33333333-3333-3333-3333-333333333333', '55555555-5555-5555-5555-555555555555'];

describe.skipIf(!url)('Mimical: descarga, vínculo y permiso', () => {
  let base = '';
  let server: ReturnType<typeof app.listen>;
  const llamar = (ruta: string, body?: unknown, h: Record<string, string> = { cookie: `${COOKIE_DE_SESION}=prueba` }) =>
    fetch(`${base}/api${ruta}`, { method: body ? 'POST' : 'GET', headers: { 'Content-Type': 'application/json', ...h }, body: body ? JSON.stringify(body) : undefined });
  const pedir = async (ruta: string, body?: unknown, h?: Record<string, string>) => { const r = await llamar(ruta, body, h); return { status: r.status, ...await r.json() }; };
  const codigoPara = async (identidad: string | null) => (await pedir('/mimical', { identidad })).codigo as string;
  const contrato = '/integrations/mimical';
  const activar = (code: string, activationScope: string, installationKey = randomUUID()) => pedir(`${contrato}/activate`, { activationScope, code, installationKey, mimicalVersion: VERSION_MIMICAL }, {});
  const validar = (token: string, installationKey: string, mimicalVersion = VERSION_MIMICAL) => pedir(`${contrato}/validate`, { installationKey, mimicalVersion }, { authorization: `Bearer ${token}` });
  const personas = async () => (await pedir('/mimical')).personas;

  beforeAll(async () => {
    await db().query('drop schema public cascade; create schema public;');
    await migrar(db());
    for (const [id, sesion] of [[U, 'prueba'], [OTRO, 'ajena']]) {
      await db().query(`insert into usuarios (id, email, nombre, rol, estado) values ($1, $2, 'Baltazar', 'trader', 'activo')`, [id, `${sesion}@x`]);
      await insertarSesion(db(), hashSecreto(sesion), id, '2100-01-01');
    }
    await db().query(`insert into identidades (id, usuario_id, nombre) values ('${ALANIS}', '${U}', 'Alanis')`);
    server = app.listen(0);
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(async () => { server.close(); await db().end(); });

  it('el código baja el paquete de cada uno, sin gastarse; sin sesión no se crean', async () => {
    for (const [identidad, nombre] of [[null, `MIMICAL-${VERSION_MIMICAL}-NodalBots.zip`], [ALANIS, `MIMICAL-${VERSION_MIMICAL}-Identidad-NodalBots.zip`]] as const) {
      const codigo = await codigoPara(identidad);
      for (let i = 0; i < 2; i += 1) {
        const r = await llamar(`/mimical/${codigo}`, undefined, {});
        expect([r.status, r.headers.get('content-disposition')]).toEqual([200, `attachment; filename="${nombre}"`]);
        expect(Buffer.from(await r.arrayBuffer()).subarray(0, 2).toString()).toBe('PK');
      }
    }
    expect((await llamar('/mimical/AAAAAAAA', undefined, {})).status).toBe(404);
    expect((await pedir('/mimical', { identidad: null }, {})).status).toBe(401);
    expect(await pedir('/mimical', { identidad: ALANIS }, { cookie: `${COOKIE_DE_SESION}=ajena` })).toMatchObject({ status: 422, code: 'IDENTIDAD_INVALIDA' });
    expect((await pedir('/mimical', { identidad: 'x' })).code).toBe('PEDIDO_INVALIDO');
  });

  it('se vincula una vez y con el paquete correcto; equivocarse de paquete no gasta el código', async () => {
    const [codigo, clave] = [await codigoPara(ALANIS), randomUUID()];
    expect((await activar(codigo, 'personal')).status).toBe(401);
    const vinculo = await activar(`${codigo.slice(0, 4)}-${codigo.slice(4).toLowerCase()}`, 'identity', clave);
    expect(vinculo).toMatchObject({ status: 201, ownerLabel: 'Alanis', installationId: expect.any(String) });
    expect((await activar(codigo, 'identity')).status).toBe(401);
    expect((await llamar(`/mimical/${codigo}`, undefined, {})).status).toBe(404);
    expect(await validar(vinculo.installationToken, clave)).toEqual({ status: 200, allowNewCycles: true, ownerLabel: 'Alanis' });
    // La credencial copiada a otra PC no sirve.
    expect(await validar(vinculo.installationToken, randomUUID())).toMatchObject({ status: 401, allowNewCycles: false });
    expect((await activar(await codigoPara(null), 'otro')).status).toBe(422);
  });

  it('el código del conector no vincula Mimical, ni al revés', async () => {
    const conector = (await pedir('/instalador', { identidad: null })).codigo;
    expect((await activar(conector, 'personal')).status).toBe(401);
    expect((await llamar(`/mimical/${conector}`, undefined, {})).status).toBe(404);
    const mimical = await codigoPara(null);
    expect((await pedir('/integrations/ninjatrader/pair', { code: mimical, connectorVersion: '0.19' }, {})).status).toBe(401);
    expect((await llamar(`/instalador/${mimical}`, undefined, {})).status).toBe(404);
  });

  it('vincular otra PC reemplaza la anterior, solo la de esa persona; se ve la versión que informa', async () => {
    const [uno, otro] = [randomUUID(), randomUUID()];
    const a = await activar(await codigoPara(null), 'personal', uno);
    const b = await activar(await codigoPara(null), 'personal', otro);
    expect((await validar(a.installationToken, uno)).status).toBe(401);
    expect((await validar(b.installationToken, otro, '1.1.0.8')).status).toBe(200);
    expect(await personas()).toMatchObject([{ identidad: null, mimical: { version: '1.1.0.8', desactualizado: true } }, { identidad: { nombre: 'Alanis' }, mimical: { version: VERSION_MIMICAL, desactualizado: false } }]);
  });

  it('un usuario sin acceso no empieza ciclos nuevos; una identidad finalizada tampoco', async () => {
    const [propia, ajena] = [randomUUID(), randomUUID()];
    const [mio, suyo] = [await activar(await codigoPara(null), 'personal', propia), await activar(await codigoPara(ALANIS), 'identity', ajena)];
    await db().query(`update usuarios set estado = 'revocado' where id = '${U}'`);
    expect(await validar(mio.installationToken, propia)).toMatchObject({ status: 200, allowNewCycles: false });
    await db().query(`update usuarios set estado = 'activo' where id = '${U}'`);
    expect(await pedir('/identidades/cambios', { cambios: [{ tipo: 'estado', identidad: ALANIS, estado: 'finalizada' }] })).toMatchObject({ status: 200 });
    expect((await validar(suyo.installationToken, ajena)).status).toBe(401);
    expect((await validar(mio.installationToken, propia)).status).toBe(200);
    expect((await personas()).length).toBe(1);
  });
});
