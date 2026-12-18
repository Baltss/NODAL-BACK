import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import type pg from 'pg';

const carpeta = path.join(import.meta.dirname, 'migrations');

/** Aplica, en orden y una sola vez, los .sql de DataBase/migrations. Devuelve los aplicados. */
export async function migrar(pool: pg.Pool): Promise<string[]> {
  await pool.query('create table if not exists schema_migraciones (nombre text primary key, aplicada_at timestamptz not null default now())');
  const { rows } = await pool.query<{ nombre: string }>('select nombre from schema_migraciones');
  const aplicadas = new Set(rows.map((r) => r.nombre));
  const pendientes = (await readdir(carpeta)).filter((f) => f.endsWith('.sql') && !aplicadas.has(f)).sort();

  for (const nombre of pendientes) {
    const sql = await readFile(path.join(carpeta, nombre), 'utf8');
    const cliente = await pool.connect();
    try {
      await cliente.query('begin');
      await cliente.query(sql);
      await cliente.query('insert into schema_migraciones (nombre) values ($1)', [nombre]);
      await cliente.query('commit');
    } catch (error) {
      await cliente.query('rollback');
      throw new Error(`Falló la migración ${nombre}: ${(error as Error).message}`);
    } finally {
      cliente.release();
    }
  }
  return pendientes;
}
