import { createHash, randomBytes } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { migrar } from '../../DataBase/migrar';

// Necesita una base de prueba vacía: TEST_DATABASE_URL (el servidor la usa como DATABASE_URL).
const url = process.env.TEST_DATABASE_URL;
if (url) process.env.DATABASE_URL = url;
const { db } = await import('../../DataBase/db');
const { app } = await import('../../app');
const { crearCodigoDeEnlace } = await import('../../Services/Conector/SV_Conector');
const { VERSION_CONECTOR } = await import('../../Services/Conector/SV_Actualizacion');
const INSTALADOR = join(process.cwd(), 'private', 'downloads', 'NODAL-Conector-V2.exe');

const U = '11111111-1111-1111-1111-111111111111';
const OTRO = '44444444-4444-4444-4444-444444444444';
const IDENTIDAD = '55555555-5555-5555-5555-555555555555';
const sha = (t: string) => createHash('sha256').update(t, 'utf8').digest('hex');
const sobre = (evento: object) => { const payload = JSON.stringify(evento); return { payload, sha256: sha(payload) }; };
const ejecucion = (eventId: string, accountName = '2234971', price = 21000) => ({
  kind: 'execution', eventId, occurredAt: '2026-12-21T15:00:00.000Z', accountName, connectionName: 'Live', providerName: 'Provider31',
  instrument: 'NQ 03-27', marketPosition: 'Long', executionId: `x-${eventId}`, orderId: 'o1', orderAction: 'Buy', price, quantity: 1 });

describe.skipIf(!url)('contrato del conector', () => {
  let base = '';
  let server: ReturnType<typeof app.listen>;
  const post = (ruta: string, body?: unknown, token?: string) => fetch(`${base}/api/integrations/ninjatrader/${ruta}`, {
    method: 'POST', headers: { ...(body === undefined ? {} : { 'Content-Type': 'application/json' }), ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body) });

  beforeAll(async () => {
    await db().query('drop schema public cascade; create schema public;');
    await migrar(db());
    await db().query(`insert into usuarios (id, email, nombre, rol, estado) values ('${U}', 't@x', 'T', 'trader', 'activo'), ('${OTRO}', 'o@x', 'O', 'trader', 'activo')`);
    await db().query(`insert into identidades (id, usuario_id, nombre) values ('${IDENTIDAD}', '${U}', 'Alanis')`);
    server = app.listen(0);
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(async () => { server.close(); await db().end(); });

  let acceso = '';
  let refresh = '';

  it('vincula la PC con un código de un solo uso', async () => {
    const codigo = await crearCodigoDeEnlace(db(), U, null);
    const r = await post('pair', { code: `${codigo.slice(0, 4)}-${codigo.slice(4)}`, connectorVersion: '0.19' });
    expect(r.status).toBe(201);
    const sesion = await r.json();
    expect(Object.keys(sesion).sort()).toEqual(['accessExpiresAt', 'accessToken', 'connectorId', 'refreshExpiresAt', 'refreshToken']);
    acceso = sesion.accessToken; refresh = sesion.refreshToken;
    expect((await post('pair', { code: codigo, connectorVersion: '0.19' })).status).toBe(401);
    expect((await post('pair', { code: codigo })).status).toBe(422);
  });

  it('sin token válido no entra; el latido registra versión y señal', async () => {
    expect((await post('heartbeat', undefined, 'otro')).status).toBe(401);
    const r = await post('heartbeat', { connectorVersion: '0.20' }, acceso);
    expect(r.status).toBe(202);
    expect(r.headers.get('cache-control')).toContain('no-store');
    expect((await db().query('select version, ultima_senal_at is not null senal from conectores')).rows).toEqual([{ version: '0.20', senal: true }]);
    // Con instalador publicado se ofrece con su versión y su huella, y se descarga; sin él, ni oferta ni descarga.
    const exe = existsSync(INSTALADOR) ? readFileSync(INSTALADOR) : null;
    expect(await r.json()).toEqual(exe
      ? { accepted: true, update: { latestVersion: VERSION_CONECTOR, sha256: createHash('sha256').update(exe).digest('hex').toUpperCase() } }
      : { accepted: true });
    const descarga = await post('update', {}, acceso);
    expect(descarga.status).toBe(exe ? 200 : 404);
    if (exe) expect(Buffer.from(await descarga.arrayBuffer()).equals(exe)).toBe(true);
  });

  it('telemetría v2: guarda, reconoce repetidos, separa conflictos y simuladores', async () => {
    const lote = (events: object[]) => ({ protocol: 2, batchId: randomBytes(16).toString('hex'), events });
    const r = await post('telemetry/v2', lote([sobre(ejecucion('e1')), sobre(ejecucion('e2', 'Sim101'))]), acceso);
    expect(r.status).toBe(200);
    const cuerpo = await r.json();
    expect(cuerpo.protocol).toBe(2);
    expect(cuerpo.receipts.map((x: { status: string }) => x.status)).toEqual(['persisted', 'excluded']);
    const otra = await post('telemetry/v2', lote([sobre(ejecucion('e1')), sobre(ejecucion('e1b', '2234971', 21000)), sobre({ ...ejecucion('e3'), executionId: 'x-e1' })]), acceso);
    // e1 repetido idéntico: persisted. e3 es la misma ejecución que e1 vista con otro id: un solo hecho.
    expect((await otra.json()).receipts.map((x: { status: string }) => x.status)).toEqual(['persisted', 'persisted', 'persisted']);
    const cambiado = await post('telemetry/v2', lote([sobre(ejecucion('e1', '2234971', 99999))]), acceso);
    expect((await cambiado.json()).receipts[0].status).toBe('conflict');
    expect((await db().query('select count(*)::int n from ninja_eventos')).rows[0].n).toBe(2);
    const roto = { ...sobre(ejecucion('e4')), sha256: 'a'.repeat(64) };
    expect((await post('telemetry/v2', lote([roto]), acceso)).status).toBe(422);
  });

  it('inventario: guarda la foto de cuentas', async () => {
    const inv = { kind: 'inventory_snapshot', eventId: 'i1', observedAt: '2026-12-21T15:00:00.000Z', accounts: [{ accountName: '2234971', connectionName: 'Live',
      connectionStatus: 'Connected', providerName: 'Provider31', cashValue: 12000, netLiquidation: 12000, totalCashBalance: 12000, realizedProfitLoss: 0, unrealizedProfitLoss: 0 }] };
    expect((await post('ingest', inv, acceso)).status).toBe(202);
    expect((await post('ingest', { kind: 'otra' }, acceso)).status).toBe(422);
    expect((await db().query('select count(*)::int n from ninja_inventarios')).rows[0].n).toBe(1);
  });

  it('link: asigna la PC a una identidad del mismo dueño; un código de otro usuario no', async () => {
    const ajeno = await crearCodigoDeEnlace(db(), OTRO, null);
    expect((await post('link', { code: ajeno }, acceso)).status).toBe(409);
    const propio = await crearCodigoDeEnlace(db(), U, IDENTIDAD);
    expect((await post('link', { code: propio }, acceso)).status).toBe(201);
    expect((await db().query('select usuario_id, identidad_id from conectores')).rows).toEqual([{ usuario_id: U, identidad_id: IDENTIDAD }]);
  });

  it('refresh rota el acceso y conserva el refresh; el acceso viejo deja de servir', async () => {
    const r = await post('refresh', undefined, refresh);
    expect(r.status).toBe(200);
    const nueva = await r.json();
    expect(nueva.refreshToken).toBe(refresh);
    expect((await post('heartbeat', undefined, acceso)).status).toBe(401);
    expect((await post('heartbeat', undefined, nueva.accessToken)).status).toBe(202);
    expect((await post('refresh', undefined, 'cualquiera')).status).toBe(401);
  });
});
