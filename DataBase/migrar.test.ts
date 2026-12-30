import { readFile } from 'node:fs/promises';
import path from 'node:path';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { migrar } from './migrar';

// Necesita una base de prueba vacía: TEST_DATABASE_URL.
const url = process.env.TEST_DATABASE_URL;

describe.skipIf(!url)('migraciones', () => {
  const pool = new pg.Pool({ connectionString: url });

  beforeAll(async () => {
    await pool.query('drop schema public cascade; create schema public;');
  });
  afterAll(() => pool.end());

  it('se aplican una sola vez', async () => {
    expect((await migrar(pool)).length).toBeGreaterThan(0);
    expect(await migrar(pool)).toEqual([]);
  });

  it('la comisión que ya tenía cada uno pasa a ser su acuerdo de siempre (0% y 40%)', async () => {
    const cliente = await pool.connect();
    try {
      await cliente.query('begin');
      const sql = await readFile(path.join(import.meta.dirname, 'migrations/013_salas_y_acuerdos.sql'), 'utf8');
      await cliente.query('alter table usuarios add column comision_bps int');
      await cliente.query(`insert into usuarios (email, nombre, rol, comision_bps) values ('b@x', 'B', 'trader', 0), ('a@x', 'A', 'trader', 4000), ('p@x', 'P', 'trader', null)`);
      await cliente.query(sql.slice(sql.indexOf('insert into acuerdos')));
      expect((await cliente.query('select nombre, desde, trader_bps from acuerdos join usuarios on id = usuario_id order by nombre')).rows)
        .toEqual([{ nombre: 'A', desde: '2020-01', trader_bps: 6_000 }, { nombre: 'B', desde: '2020-01', trader_bps: 10_000 }]);
    } finally { await cliente.query('rollback'); cliente.release(); }
  });

  it('la base no tiene lógica: ni funciones, ni triggers, ni vistas', async () => {
    const { rows } = await pool.query(`
      select (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public')::int funciones,
             (select count(*) from pg_trigger t join pg_class c on c.oid = t.tgrelid join pg_namespace n on n.oid = c.relnamespace
               where n.nspname = 'public' and not t.tgisinternal)::int triggers,
             (select count(*) from pg_views where schemaname = 'public')::int vistas`);
    expect(rows[0]).toEqual({ funciones: 0, triggers: 0, vistas: 0 });
  });

  it('una misma ejecución vista desde dos PCs se guarda una sola vez', async () => {
    const usuario = (await pool.query(`insert into usuarios (email, nombre, rol) values ('t@x', 'T', 'trader') returning id`)).rows[0].id;
    const pcs = await pool.query(`insert into conectores (usuario_id) values ($1), ($1) returning id`, [usuario]);
    const insertar = (conector: string, eventId: string) =>
      pool.query(
        `insert into ninja_eventos (conector_id, event_id, tipo, cuenta, conexion, ocurrido_at, payload)
         values ($1, $2, 'execution', '2234971', 'Live', now(), '{"executionId":"E1"}') on conflict do nothing`,
        [conector, eventId]
      );
    await insertar(pcs.rows[0].id, 'a');
    await insertar(pcs.rows[1].id, 'b');
    const { rows } = await pool.query(`select count(*)::int n from ninja_eventos`);
    expect(rows[0].n).toBe(1);
  });
});
