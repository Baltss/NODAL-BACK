import type { AddressInfo } from 'node:net';
import { exportJWK, generateKeyPair, SignJWT } from 'jose';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { migrar } from '../../DataBase/migrar';

// Necesita una base de prueba vacía: TEST_DATABASE_URL (el servidor la usa como DATABASE_URL).
const url = process.env.TEST_DATABASE_URL;
if (url) process.env.DATABASE_URL = url;
process.env.GOOGLE_CLIENT_ID = 'nodal.apps.googleusercontent.com';
const { db } = await import('../../DataBase/db');
const { app } = await import('../../app');

const [T, PENDIENTE] = ['11111111-1111-1111-1111-111111111111', '22222222-2222-2222-2222-222222222222'];

describe.skipIf(!url)('sesión con Google', () => {
  let base = '';
  let server: ReturnType<typeof app.listen>;
  let google: CryptoKeyPair;
  /** Una credencial como la de Google; cada test cambia solo lo que prueba. */
  const credencial = (v: Record<string, unknown> = {}, llave = google.privateKey) => new SignJWT({
    iss: 'https://accounts.google.com', aud: 'nodal.apps.googleusercontent.com', sub: 'g-1', email: 'T@x', email_verified: true, exp: Math.floor(Date.now() / 1000) + 3600, ...v,
  }).setProtectedHeader({ alg: 'RS256', kid: 'k1' }).sign(llave);
  const pedir = async (method: string, ruta: string, v: { cookie?: string; body?: unknown } = {}) => {
    const r = await fetch(base + ruta, { method, headers: { 'Content-Type': 'application/json', ...(v.cookie ? { cookie: v.cookie } : {}) }, body: v.body ? JSON.stringify(v.body) : undefined });
    return { status: r.status, cookie: r.headers.get('set-cookie'), ...await r.json() };
  };
  const entrar = async (c: string | Promise<string>) => pedir('POST', '/api/sesion', { body: { credencial: await c } });
  const soloToken = (cookie: string | null) => cookie!.split(';')[0];

  beforeAll(async () => {
    google = await generateKeyPair('RS256');
    const jwks = { keys: [{ ...await exportJWK(google.publicKey), kid: 'k1', alg: 'RS256' }] };
    const real = globalThis.fetch;
    vi.stubGlobal('fetch', (u: string | URL, o?: RequestInit) => String(u).startsWith('https://www.googleapis.com/') ? Promise.resolve(Response.json(jwks)) : real(u, o));
    await db().query('drop schema public cascade; create schema public;');
    await migrar(db());
    await db().query(`insert into usuarios (id, email, nombre, rol, estado) values ('${T}', 't@x', 'Tito', 'trader', 'activo'), ('${PENDIENTE}', 'p@x', 'P', 'trader', 'pendiente')`);
    server = app.listen(0);
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(async () => { vi.unstubAllGlobals(); server.close(); await db().end(); });

  it('sin sesión no hay datos', async () => {
    expect(await pedir('GET', '/api/sesion')).toMatchObject({ status: 200, usuario: null });
    for (const cookie of [undefined, '__Host-nodal=inventado', '__Host-nodal='])
      expect(await pedir('GET', '/api/operaciones', { cookie })).toMatchObject({ status: 401, code: 'SIN_SESION' });
    expect(await pedir('POST', '/api/operaciones/cambios', { body: {} })).toMatchObject({ status: 401, code: 'SIN_SESION' });
  });

  it('entra, la cookie queda protegida, y al salir deja de valer', async () => {
    const r = await entrar(credencial());
    expect(r).toMatchObject({ status: 200, usuario: { nombre: 'Tito', email: 't@x', rol: 'trader', sala: null } });
    expect(r.usuario).not.toHaveProperty('id');
    for (const parte of ['__Host-nodal=', 'HttpOnly', 'Secure', 'SameSite=Strict', 'Path=/']) expect(r.cookie).toContain(parte);
    const cookie = soloToken(r.cookie);
    expect((await db().query('select token_hash from sesiones')).rows[0].token_hash).not.toBe(cookie.split('=')[1]);
    expect(await pedir('GET', '/api/sesion', { cookie: `otra=1; ${cookie}` })).toMatchObject({ usuario: { nombre: 'Tito' } });
    expect((await pedir('GET', '/api/operaciones', { cookie })).status).toBe(200);
    await pedir('DELETE', '/api/sesion', { cookie });
    expect((await pedir('GET', '/api/operaciones', { cookie })).status).toBe(401);
  });

  it('rechaza una credencial que no es de Google, es de otra aplicación, venció o no tiene el correo verificado', async () => {
    const falsa = (await generateKeyPair('RS256')).privateKey;
    const malas = [credencial({}, falsa), credencial({ aud: 'otra-app' }), credencial({ iss: 'https://otro.com' }), credencial({ exp: 1000 }), credencial({ email_verified: false }), 'cualquier.cosa.acá'];
    for (const mala of malas) expect(await entrar(mala)).toMatchObject({ status: 401, code: 'GOOGLE_INVALIDO', cookie: null });
    expect(await pedir('POST', '/api/sesion', { body: { credencial: 5 } })).toMatchObject({ status: 422 });
  });

  it('quien no tiene acceso no entra: queda su pedido, una sola vez; dado de baja, lo pide de nuevo', async () => {
    const nadie = () => entrar(credencial({ sub: 'g-2', email: 'Nadie@x', name: ' Nadia ' }));
    for (let i = 0; i < 2; i += 1) expect(await nadie()).toMatchObject({ status: 403, code: 'ACCESO_PENDIENTE', mensaje: 'Nadie@x', cookie: null });
    expect(await entrar(credencial({ sub: 'g-3', email: 'p@x' }))).toMatchObject({ status: 403, code: 'ACCESO_PENDIENTE' });
    const ver = async () => (await db().query(`select nombre, rol, estado, google_id from usuarios where lower(email) = 'nadie@x'`)).rows;
    const pedidos = async () => (await db().query(`select count(*)::int n from auditoria where accion = 'admin:pidio_acceso'`)).rows[0].n;
    expect(await ver()).toEqual([{ nombre: 'Nadia', rol: 'trader', estado: 'pendiente', google_id: 'g-2' }]);
    expect(await pedidos()).toBe(1);
    await db().query(`update usuarios set estado = 'revocado', rol = 'master' where google_id = 'g-2'`);
    expect(await nadie()).toMatchObject({ code: 'ACCESO_PENDIENTE' });
    expect(await ver()).toMatchObject([{ rol: 'trader', estado: 'pendiente' }]);
    expect(await pedidos()).toBe(2);
  });

  it('queda atado a su cuenta de Google: otra con el mismo correo no entra, y la suya sí aunque cambie de correo', async () => {
    expect(await entrar(credencial({ sub: 'g-otra' }))).toMatchObject({ status: 403, code: 'SIN_CUENTA' });
    expect(await entrar(credencial({ email: 'nuevo@x' }))).toMatchObject({ status: 200, usuario: { email: 't@x' } });
  });

  it('una sesión vencida o de un usuario revocado no sirve', async () => {
    const cookie = soloToken((await entrar(credencial())).cookie);
    await db().query(`update usuarios set estado = 'revocado' where id = '${T}'`);
    expect((await pedir('GET', '/api/operaciones', { cookie })).status).toBe(401);
    await db().query(`update usuarios set estado = 'activo' where id = '${T}'`);
    expect((await pedir('GET', '/api/operaciones', { cookie })).status).toBe(200);
    await db().query(`update sesiones set expira_at = now() - interval '1 second'`);
    expect((await pedir('GET', '/api/operaciones', { cookie })).status).toBe(401);
  });
});
