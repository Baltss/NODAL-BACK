import pg from 'pg';
import { config } from './config';

// Montos en centavos (bigint) vuelven como number: alcanzan para cualquier saldo real.
pg.types.setTypeParser(pg.types.builtins.INT8, (v) => Number(v));

let pool: pg.Pool | null = null;

export const db = (): pg.Pool => (pool ??= new pg.Pool({ connectionString: config.databaseUrl(), max: 10 }));

/** Ejecuta `fn` en una transacción: todo o nada. */
export async function transaccion<T>(fn: (cliente: pg.PoolClient) => Promise<T>): Promise<T> {
  const cliente = await db().connect();
  try {
    await cliente.query('begin');
    const resultado = await fn(cliente);
    await cliente.query('commit');
    return resultado;
  } catch (error) {
    await cliente.query('rollback');
    throw error;
  } finally {
    cliente.release();
  }
}
