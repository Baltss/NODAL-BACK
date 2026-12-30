import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { periodoDe } from '../../Domain/Periodos/periodo';
import { migrar } from '../../DataBase/migrar';
import { COOKIE_DE_SESION } from '../../Middlewares/sesion';
import { insertarSesion } from '../../Models/Usuarios/MD_TB_Usuarios';
import { hashSecreto } from '../../Security/secretos';
import { codigoTotp, pasoDe } from '../../Security/totp';

// Necesita una base de prueba vacía: TEST_DATABASE_URL (el servidor la usa como DATABASE_URL).
const url = process.env.TEST_DATABASE_URL;
if (url) process.env.DATABASE_URL = url;
const { db } = await import('../../DataBase/db');
const { app } = await import('../../app');

const id = (n: number) => `${String(n).repeat(8)}-1111-1111-1111-111111111111`;
const [YO, OTRO, TRADER, PIDE] = [id(1), id(2), id(3), id(4)];

describe.skipIf(!url)('Administración por HTTP', () => {
  let base = '';
  let server: ReturnType<typeof app.listen>;
  const pedir = async (quien: string | null, ruta: string, body?: unknown) => {
    const r = await fetch(`${base}/api/admin${ruta}`, { method: body ? 'POST' : 'GET', headers: { 'Content-Type': 'application/json', ...(quien && { cookie: `${COOKIE_DE_SESION}=${quien}` }) }, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, ...await r.json() };
  };
  const cambiar = (cambio: object, quien = 'yo') => pedir(quien, '/usuarios', cambio);
  const ver = async (usuario: string) => (await pedir('yo', '/usuarios')).usuarios.find((u: { id: string }) => u.id === usuario);
  const secretos = new Map<string, string>();
  /** El código que mostraría el celular; `corrido`: pasos de 30 segundos, porque cada uno sirve una vez. */
  const codigo = (quien: string, corrido = 0) => codigoTotp(secretos.get(quien)!, pasoDe(new Date()) + corrido);

  beforeAll(async () => {
    await db().query('drop schema public cascade; create schema public;');
    await migrar(db());
    for (const [usuario, sesion, rol, estado] of [[YO, 'yo', 'master', 'activo'], [OTRO, 'otro', 'master', 'activo'], [TRADER, 'trader', 'trader', 'activo'], [PIDE, null, 'trader', 'pendiente']]) {
      await db().query(`insert into usuarios (id, email, nombre, rol, estado) values ($1, $2, $3, $4, $5)`, [usuario, `${usuario}@x`, sesion ?? 'Pide', rol, estado]);
      if (sesion) await insertarSesion(db(), hashSecreto(sesion), usuario!, '2100-01-01');
    }
    server = app.listen(0);
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(async () => { server.close(); await db().end(); });

  it('sin sesión, siendo trader o sin el código del celular, no se ve ni se cambia nada', async () => {
    for (const [ruta, body] of [['/usuarios'], ['/historial'], ['/salas', { tipo: 'crear_sala', nombre: 'X', admin: TRADER }], ['/usuarios', { tipo: 'rechazar', usuario: PIDE }]] as [string, object?][]) {
      expect(await pedir(null, ruta, body)).toMatchObject({ status: 401 });
      expect(await pedir('trader', ruta, body)).toMatchObject({ status: 403, code: 'SIN_PERMISO' });
      expect(await pedir('yo', ruta, body)).toMatchObject({ status: 403, code: 'FALTA_SEGUNDO_FACTOR' });
    }
    expect(await pedir('trader', '/segundo-factor')).toMatchObject({ status: 403 });
    expect(await pedir('trader', '/segundo-factor', { codigo: '123456' })).toMatchObject({ status: 403 });
  });

  it('se activa con el primer código, que no sirve de nuevo; recargar antes no cambia la clave', async () => {
    const { activar: a, verificado } = await pedir('yo', '/segundo-factor');
    expect([verificado, a.enlace]).toEqual([false, `otpauth://totp/NODAL:${encodeURIComponent(`${YO}@x`)}?secret=${a.secreto}&issuer=NODAL`]);
    expect((await pedir('yo', '/segundo-factor')).activar).toEqual(a);
    secretos.set('yo', a.secreto);
    expect(await pedir('yo', '/segundo-factor', { codigo: '12' })).toMatchObject({ status: 422, code: 'CODIGO_INVALIDO' });
    const actual = codigo('yo');
    expect(await pedir('yo', '/segundo-factor', { codigo: `${actual.slice(0, 3)} ${actual.slice(3)}` })).toMatchObject({ status: 200 });
    expect(await pedir('yo', '/segundo-factor')).toEqual({ status: 200, ok: true, verificado: true });
    expect((await pedir('yo', '/usuarios')).status).toBe(200);
    expect(await pedir('yo', '/segundo-factor', { codigo: actual })).toMatchObject({ status: 422 });
    // Vale para esa sesión y por 12 horas; ya activado, la clave no se vuelve a mostrar.
    await insertarSesion(db(), hashSecreto('yo-celular'), YO, '2100-01-01');
    expect(await pedir('yo-celular', '/usuarios')).toMatchObject({ code: 'FALTA_SEGUNDO_FACTOR' });
    expect(await pedir('yo-celular', '/segundo-factor')).toEqual({ status: 200, ok: true, verificado: false });
    await db().query(`update sesiones set segundo_factor_at = now() - interval '13 hours'`);
    expect(await pedir('yo', '/usuarios')).toMatchObject({ code: 'FALTA_SEGUNDO_FACTOR' });
    await db().query(`update sesiones set segundo_factor_at = now() where token_hash = $1`, [hashSecreto('yo')]);
  });

  it('a los cinco códigos malos se bloquea, aunque el siguiente sea bueno', async () => {
    secretos.set('otro', (await pedir('otro', '/segundo-factor')).activar.secreto);
    for (let i = 0; i < 5; i += 1) expect(await pedir('otro', '/segundo-factor', { codigo: 'x' })).toMatchObject({ status: 422 });
    expect(await pedir('otro', '/segundo-factor', { codigo: codigo('otro') })).toMatchObject({ status: 429, code: 'BLOQUEADO' });
    await db().query(`update segundos_factores set bloqueado_hasta = now() - interval '1 second'`);
    expect(await pedir('otro', '/segundo-factor', { codigo: codigo('otro') })).toMatchObject({ status: 200 });
  });

  it('aprobar un pedido le da acceso con su nombre y su comisión; una sola vez', async () => {
    expect(await ver(PIDE)).toMatchObject({ estado: 'pendiente', nombre: 'Pide', conector: null });
    expect(await cambiar({ tipo: 'aprobar', usuario: PIDE, nombre: 'Pedro', comisionBps: 4_000 })).toMatchObject({ status: 200 });
    expect(await ver(PIDE)).toMatchObject({ estado: 'activo', nombre: 'Pedro', acuerdos: [{ desde: periodoDe(new Date()), traderBps: 6_000, admins: [] }], rol: 'trader', sala: null });
    expect(await cambiar({ tipo: 'aprobar', usuario: PIDE, nombre: 'Otro', comisionBps: 0 })).toMatchObject({ status: 422, code: 'CAMBIO_INVALIDO' });
    for (const malo of [{ tipo: 'aprobar', usuario: PIDE, nombre: 'P', comisionBps: 10_001 }, { tipo: 'rol', usuario: PIDE, rol: 'admin' }, { tipo: 'desactivar', usuario: 'x' }, { tipo: 'borrar', usuario: PIDE }, []])
      expect(await cambiar(malo)).toMatchObject({ code: 'PEDIDO_INVALIDO' });
  });

  it('desactivar corta su sesión y sus PCs, y conserva sus registros', async () => {
    await db().query(`insert into conectores (usuario_id, ultima_senal_at) values ('${TRADER}', now())`);
    expect((await ver(TRADER)).conector).toMatchObject({ enLinea: true });
    const app_ = () => fetch(`${base}/api/inicio`, { headers: { cookie: `${COOKIE_DE_SESION}=trader` } }).then((r) => r.status);
    expect(await app_()).toBe(200);
    expect(await cambiar({ tipo: 'desactivar', usuario: TRADER })).toMatchObject({ status: 200 });
    expect(await app_()).toBe(401);
    expect(await ver(TRADER)).toMatchObject({ estado: 'revocado', conector: null, nombre: 'trader' });
    expect(await cambiar({ tipo: 'reactivar', usuario: TRADER })).toMatchObject({ status: 200 });
    expect(await app_()).toBe(401); // Tiene que volver a entrar.
  });

  it('arma salas, mueve gente y reparte; lo que no se puede no cambia nada', async () => {
    const sala = (cambio: object) => pedir('yo', '/salas', cambio);
    const salas = async () => (await pedir('yo', '/usuarios')).salas;
    const mes = periodoDe(new Date());
    expect(await sala({ tipo: 'crear_sala', nombre: 'Norte', admin: TRADER })).toMatchObject({ status: 200 });
    expect(await sala({ tipo: 'crear_sala', nombre: 'NORTE', admin: PIDE })).toMatchObject({ status: 422, code: 'CAMBIO_INVALIDO' });
    const [{ id: norte }] = await salas();
    expect(await sala({ tipo: 'mover', usuario: PIDE, sala: norte })).toMatchObject({ status: 200 });
    expect(await ver(PIDE)).toMatchObject({ sala: norte, adminsDeArriba: [TRADER] });
    const reparto = { tipo: 'reparto', usuario: PIDE, desde: mes, traderBps: 5_000, admins: [{ admin: TRADER, bps: 1_500 }] };
    expect(await sala(reparto)).toMatchObject({ status: 200 });
    expect((await ver(PIDE)).acuerdos).toEqual([{ desde: mes, traderBps: 5_000, admins: [{ admin: TRADER, bps: 1_500 }] }]);
    expect(await sala({ ...reparto, admins: [{ admin: YO, bps: 1 }] })).toMatchObject({ status: 422 });
    for (const malo of [{ ...reparto, desde: '2026-13' }, { ...reparto, traderBps: -1 }, { ...reparto, admins: [null] }, { tipo: 'mover', usuario: PIDE }, { tipo: 'crear_sala', nombre: 'x'.repeat(61), admin: PIDE }]) expect(await sala(malo)).toMatchObject({ code: 'PEDIDO_INVALIDO' });
    // Quien administra no se puede desactivar, y una sala con gente no se elimina.
    expect(await cambiar({ tipo: 'desactivar', usuario: TRADER })).toMatchObject({ status: 422, mensaje: expect.stringContaining('Norte') });
    expect(await sala({ tipo: 'eliminar_sala', sala: norte })).toMatchObject({ status: 422 });
    // Pasa a administrarla alguien de adentro: ocupa el lugar del anterior.
    expect(await sala({ tipo: 'editar_sala', sala: norte, nombre: 'Norte', admin: PIDE })).toMatchObject({ status: 200 });
    expect([await salas(), (await ver(PIDE)).sala]).toEqual([[{ id: norte, nombre: 'Norte', admin: PIDE }], null]);
    expect(await sala({ tipo: 'eliminar_sala', sala: norte })).toMatchObject({ status: 200 });
    expect(await salas()).toEqual([]);
    const { historial } = await pedir('yo', '/historial');
    expect(historial.slice(0, 5).map((h: { tipo: string; persona: string }) => [h.tipo, h.persona])).toEqual([['eliminar_sala', 'Pedro'], ['editar_sala', 'Pedro'], ['reparto', 'Pedro'], ['mover', 'Pedro'], ['crear_sala', 'trader']]);
    expect(historial[2].datos).toEqual({ antes: { desde: mes, traderBps: 6_000, admins: [] }, despues: { desde: mes, traderBps: 5_000, admins: [{ nombre: 'trader', bps: 1_500 }] } });
  });

  it('dos Admin Master que se sacan el rol a la vez: uno queda', async () => {
    const r = await Promise.all([cambiar({ tipo: 'rol', usuario: OTRO, rol: 'trader' }), cambiar({ tipo: 'rol', usuario: YO, rol: 'trader' }, 'otro')]);
    expect(r.map((x) => x.status).sort()).toEqual([200, 403]);
    expect((await db().query(`select count(*)::int n from usuarios where rol = 'master'`)).rows[0].n).toBe(1);
    const [queda, sale] = r[0].status === 200 ? ['yo', OTRO] : ['otro', YO];
    expect(await cambiar({ tipo: 'rol', usuario: sale, rol: 'master' }, queda)).toMatchObject({ status: 200 });
    // Al volver a ser Admin Master activa un código nuevo.
    expect((await db().query('select count(*)::int n from segundos_factores where usuario_id = $1', [sale])).rows[0].n).toBe(0);
    const { historial } = await pedir(queda, '/historial');
    expect(historial[0]).toMatchObject({ tipo: 'rol', autor: queda, datos: { antes: { rol: 'trader' }, despues: { rol: 'master' } } });
    expect(historial.map((h: { tipo: string }) => h.tipo)).toEqual(['rol', 'rol', 'eliminar_sala', 'editar_sala', 'reparto', 'mover', 'crear_sala', 'reactivar', 'desactivar', 'aprobar']);
  });
});
