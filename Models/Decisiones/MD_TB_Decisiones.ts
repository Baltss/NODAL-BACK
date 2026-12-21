import type pg from 'pg';
import type { Decision } from '../../Domain/Decisiones/aplicar-decisiones';

/** Decisiones vigentes (no anuladas) de un titular. */
export async function decisionesVigentes(cliente: pg.Pool | pg.PoolClient, usuarioId: string): Promise<Decision[]> {
  const { rows } = await cliente.query<Decision>(
    `select clave, solucion, datos, motivo from decisiones where usuario_id = $1 and anulada_at is null order by id`,
    [usuarioId]
  );
  return rows;
}

export async function insertarDecision(cliente: pg.Pool | pg.PoolClient, usuarioId: string, autorId: string, decision: Decision) {
  await cliente.query(
    `insert into decisiones (usuario_id, solucion, clave, datos, motivo, autor_id) values ($1, $2, $3, $4, $5, $6)`,
    [usuarioId, decision.solucion, decision.clave, JSON.stringify(decision.datos), decision.motivo.trim(), autorId]
  );
}
