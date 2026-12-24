import type pg from 'pg';
import type { ResumenDelPeriodo } from '../../Domain/Periodos/resumir-periodo';

/** Guarda el cierre; devuelve false si ese período ya estaba cerrado. */
export async function insertarCierre(cliente: pg.Pool | pg.PoolClient, usuarioId: string, autorId: string, resumen: ResumenDelPeriodo, incidenciasAbiertas: number) {
  const { rowCount } = await cliente.query(
    `insert into cierres (usuario_id, periodo, resumen, incidencias_abiertas, cerrado_por) values ($1, $2, $3, $4, $5) on conflict do nothing`,
    [usuarioId, resumen.periodo, JSON.stringify(resumen), incidenciasAbiertas, autorId]
  );
  return rowCount === 1;
}

export async function periodosCerrados(cliente: pg.Pool | pg.PoolClient, usuarioId: string): Promise<Set<string>> {
  const { rows } = await cliente.query<{ periodo: string }>('select periodo from cierres where usuario_id = $1', [usuarioId]);
  return new Set(rows.map((r) => r.periodo));
}
