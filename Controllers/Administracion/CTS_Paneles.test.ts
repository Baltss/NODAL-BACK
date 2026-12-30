import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { migrar } from '../../DataBase/migrar';
import { COOKIE_DE_SESION } from '../../Middlewares/sesion';
import { insertarEventos } from '../../Models/Ninja/MD_TB_NinjaEventos';
import { insertarInventarios } from '../../Models/Ninja/MD_TB_NinjaInventarios';
import { insertarSesion } from '../../Models/Usuarios/MD_TB_Usuarios';
import { hashSecreto } from '../../Security/secretos';
import { trade } from '../../pruebas/ninja';

// Necesita una base de prueba vacía: TEST_DATABASE_URL (el servidor la usa como DATABASE_URL).
const url = process.env.TEST_DATABASE_URL;
if (url) process.env.DATABASE_URL = url;
const { db } = await import('../../DataBase/db');
const { app } = await import('../../app');

const id = (n: number) => `${String(n).repeat(8)}-1111-1111-1111-111111111111`;
const [MASTER, ALFRED, JUANA, JAVIER, AJENO] = [1, 2, 3, 4, 5].map(id);

// NODAL → Norte (alfred) → Sur (juana) → javier. ajeno no está en ninguna sala. javier y ajeno ganan 1.000 y pierden una cuenta.
describe.skipIf(!url)('Paneles por HTTP', () => {
  let base = '';
  let server: ReturnType<typeof app.listen>;
  const pedir = async (quien: string, ruta: string, { ver, body }: { ver?: string; body?: unknown } = {}) => {
    const r = await fetch(`${base}/api${ruta}`, { method: body ? 'POST' : 'GET', headers: { 'Content-Type': 'application/json', cookie: `${COOKIE_DE_SESION}=${quien}`, ...(ver && { 'x-nodal-ver': ver }) }, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, ...await r.json() };
  };
  const nombres = (r: { traders: { nombre: string }[] }) => r.traders.map((t) => t.nombre).sort();

  beforeAll(async () => {
    await db().query('drop schema public cascade; create schema public;');
    await migrar(db());
    for (const [u, nombre, rol] of [[MASTER, 'master', 'master'], [ALFRED, 'alfred', 'trader'], [JUANA, 'juana', 'trader'], [JAVIER, 'javier', 'trader'], [AJENO, 'ajeno', 'trader']]) {
      await db().query('insert into usuarios (id, email, nombre, rol, estado) values ($1, $2, $3, $4, $5)', [u, `${nombre}@x`, nombre, rol, 'activo']);
      await insertarSesion(db(), hashSecreto(nombre), u, '2100-01-01');
      await db().query(`insert into decisiones (usuario_id, solucion, clave, datos, motivo, autor_id) values ($1, 'confirmar_punto_de_partida', 'punto_de_partida', '{"at":"2026-12-01T03:00:00.000Z","arrastreHeredadoCentavos":0}', 'x', $1)`, [u]);
    }
    await db().query(`update sesiones set segundo_factor_at = now() where usuario_id = $1`, [MASTER]);
    const { rows: [norte] } = await db().query(`insert into salas (nombre, admin_id) values ('Norte', $1) returning id`, [ALFRED]);
    const { rows: [sur] } = await db().query(`insert into salas (nombre, admin_id) values ('Sur', $1) returning id`, [JUANA]);
    await db().query('update usuarios set sala_id = $1 where id = $2', [norte.id, JUANA]);
    await db().query('update usuarios set sala_id = $1 where id = $2', [sur.id, JAVIER]);
    await db().query(`insert into acuerdos (usuario_id, desde, trader_bps) values ($1, '2020-01', 5000), ($2, '2020-01', 6000)`, [JAVIER, AJENO]);
    await db().query(`insert into acuerdos_admins (usuario_id, desde, admin_id, bps) values ($1, '2020-01', $2, 2500), ($1, '2020-01', $3, 1250)`, [JAVIER, JUANA, ALFRED]);
    for (const [n, u] of [JAVIER, AJENO].entries()) {
      const pc = `aaaaaaaa-1111-1111-1111-11111111111${n}`;
      await db().query(`insert into conectores (id, usuario_id, version, ultima_senal_at) values ($1, $2, '0.19', now())`, [pc, u]);
      await insertarInventarios(db(), [{ conector_id: pc, event_id: `i${n}`, observado_at: '2026-12-10T12:00:00.000Z', cuentas: [{ accountName: `LFE0509810921005${n}`, connectionName: 'X', cashValue: 50_000, netLiquidation: 50_000 }] }]);
      await insertarEventos(db(), [...trade(pc, `223497${n}`, '2026-12-10', '14:00', 'Short', 10_000, 11_000), ...trade(pc, `LFE0509810921005${n}`, '2026-12-10', '14:00', 'Long', 50_000, 47_900)]);
    }
    server = app.listen(0);
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(async () => { server.close(); await db().end(); });

  it('el panel de NODAL suma a todos y es solo para Admin Master', async () => {
    const r = await pedir('master', '/admin/panel?periodo=2026-12');
    expect(r).toMatchObject({ status: 200, periodo: '2026-12', otrosCentavos: 0 });
    expect(nombres(r)).toEqual(['ajeno', 'alfred', 'javier', 'juana', 'master']);
    expect(r.meses.find((m: { periodo: string }) => m.periodo === '2026-12')).toEqual({ periodo: '2026-12', facturacionCentavos: 200_000, parteCentavos: 12_500 + 40_000 });
    expect(r.traders.find((t: { nombre: string }) => t.nombre === 'javier')).toMatchObject({ sala: 'Sur', activo: true, gananciaCentavos: 100_000, parteCentavos: 12_500, cuentasVivas: 0, conector: { enLinea: true }, ultimaOperacionAt: '2026-12-10T14:00:00.000Z' });
    expect((await pedir('master', '/admin/panel?periodo=diciembre')).status).toBe(422);
    for (const quien of ['alfred', 'javier']) expect(await pedir(quien, '/admin/panel')).toMatchObject({ status: 403, code: 'SIN_PERMISO' });
  });

  it('un admin ve a los suyos y a los de las salas que dependen de él, nunca a otros', async () => {
    const alfred = await pedir('alfred', '/mi-sala?periodo=2026-12');
    expect([alfred.sala, nombres(alfred)]).toEqual(['Norte', ['javier', 'juana']]);
    expect(alfred.meses.find((m: { periodo: string }) => m.periodo === '2026-12')).toEqual({ periodo: '2026-12', facturacionCentavos: 100_000, parteCentavos: 12_500 });
    const juana = await pedir('juana', '/mi-sala?periodo=2026-12');
    expect([juana.sala, nombres(juana), juana.traders[0].parteCentavos]).toEqual(['Sur', ['javier'], 25_000]);
    // Lo que se llevan NODAL u otro admin no se muestra.
    expect(JSON.stringify(juana)).not.toMatch(/nodal|admins/i);
    for (const quien of ['javier', 'ajeno', 'master']) expect(await pedir(quien, '/mi-sala')).toMatchObject({ status: 403 });
    expect((await pedir('juana', '/sesion')).usuario.sala).toBe('Sur');
  });

  it('si un trader cambia de sala, el admin deja de verlo pero cobra lo acordado', async () => {
    const { rows: [{ sala_id }] } = await db().query('select sala_id from usuarios where id = $1', [JAVIER]);
    await db().query('update usuarios set sala_id = null where id = $1', [JAVIER]);
    const juana = await pedir('juana', '/mi-sala?periodo=2026-12');
    expect([nombres(juana), juana.otrosCentavos]).toEqual([[], 25_000]);
    expect(juana.meses.find((m: { periodo: string }) => m.periodo === '2026-12')).toEqual({ periodo: '2026-12', facturacionCentavos: 0, parteCentavos: 25_000 });
    await db().query('update usuarios set sala_id = $1 where id = $2', [sala_id, JAVIER]);
  });

  it('el inicio dice cuánto gana por administrar, solo a quien administra', async () => {
    expect((await pedir('ajeno', '/inicio')).porAdministrarCentavos).toBeNull();
    expect((await pedir('juana', '/inicio')).porAdministrarCentavos).toEqual(expect.any(Number));
  });

  it('los cierres son solo de Admin Master: ni el trader ni su admin cierran, reabren o ven un informe', async () => {
    const r = await pedir('master', '/admin/cierres?periodo=2026-12');
    expect(r.traders.map((t: { nombre: string }) => t.nombre).sort()).toEqual(['ajeno', 'alfred', 'javier', 'juana', 'master']);
    expect(r.traders.find((t: { nombre: string }) => t.nombre === 'javier')).toMatchObject({ gananciaCentavos: 100_000, comisionCentavos: 50_000, nodalCentavos: 12_500, cierre: null });
    for (const quien of ['javier', 'juana']) for (const [ruta, body] of [['/admin/cierres'], [`/admin/cierres/${id(9)}`], ['/admin/cierres', { usuario: JAVIER, periodo: '2026-12' }], ['/admin/cierres/reabrir', { usuario: JAVIER, periodo: '2026-12', motivo: 'x' }], ['/admin/punto-de-partida', { usuario: JAVIER, autoriza: true }]] as [string, object?][])
      expect(await pedir(quien, ruta, { body })).toMatchObject({ status: 403, code: 'SIN_PERMISO' });
    expect((await pedir('master', `/admin/cierres/${id(9)}`)).status).toBe(404);
    expect(await pedir('master', '/admin/cierres', { body: { usuario: JAVIER, periodo: '2026-13' } })).toMatchObject({ status: 422 });
    expect(await pedir('master', '/punto-de-partida/rehacer', { ver: JAVIER, body: {} })).toMatchObject({ code: 'SOLO_LECTURA' });
  });

  it('Admin Master ve la aplicación de un trader, sin poder cambiar nada, y queda anotado una vez', async () => {
    const suya = await pedir('javier', '/contabilidad?periodo=2026-12');
    expect(await pedir('master', '/contabilidad?periodo=2026-12', { ver: JAVIER })).toEqual(suya);
    for (const ruta of ['/inicio', '/operaciones', '/cuentas', '/broker', '/identidades', '/punto-de-partida', '/mimical']) expect((await pedir('master', ruta, { ver: JAVIER })).status).toBe(200);
    for (const ruta of ['/contabilidad/cambios', '/operaciones/cambios', '/cuentas/cambios', '/broker/cambios', '/identidades/cambios', '/punto-de-partida', '/punto-de-partida/arrastre', '/instalador', '/mimical'])
      expect(await pedir('master', ruta, { ver: JAVIER, body: { cambios: [] } })).toMatchObject({ status: 403, code: 'SOLO_LECTURA' });
    // Ni un trader ni un admin de sala pueden hacerlo, ni con la dirección a mano.
    for (const quien of ['ajeno', 'juana', 'alfred']) expect(await pedir(quien, '/contabilidad', { ver: JAVIER })).toMatchObject({ status: 403, code: 'SIN_PERMISO' });
    for (const ver of [id(9), 'x']) expect(await pedir('master', '/inicio', { ver })).toMatchObject({ status: 404 });
    const { historial } = await pedir('master', '/admin/historial');
    expect(historial.map((h: { tipo: string; persona: string }) => [h.tipo, h.persona])).toEqual([['ver', 'javier']]);
    await db().query(`update sesiones set segundo_factor_at = null`);
    expect(await pedir('master', '/inicio', { ver: JAVIER })).toMatchObject({ status: 403, code: 'FALTA_SEGUNDO_FACTOR' });
    expect((await pedir('master', '/inicio')).status).toBe(200);
  });
});
