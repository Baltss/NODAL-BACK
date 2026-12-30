import type pg from 'pg';

type Cliente = pg.Pool | pg.PoolClient;
export type SegundoFactor = { secreto: string; activado_at: Date | null; ultimo_paso: number; bloqueado_hasta: Date | null };

export async function segundoFactorDe(cliente: Cliente, usuarioId: string): Promise<SegundoFactor | null> {
  return (await cliente.query<SegundoFactor>('select secreto, activado_at, ultimo_paso, bloqueado_hasta from segundos_factores where usuario_id = $1 for update', [usuarioId])).rows[0] ?? null;
}
/** Si ya tenía uno sin confirmar, sigue siendo ese: recargar la página no invalida el QR que ya escaneó. */
export async function insertarSegundoFactor(cliente: Cliente, usuarioId: string, secreto: string) {
  await cliente.query('insert into segundos_factores (usuario_id, secreto) values ($1, $2) on conflict do nothing', [usuarioId, secreto]);
}
export async function anotarAcierto(cliente: Cliente, usuarioId: string, tokenHash: string, paso: number) {
  await cliente.query('update segundos_factores set activado_at = coalesce(activado_at, now()), ultimo_paso = $2, fallas = 0, bloqueado_hasta = null where usuario_id = $1', [usuarioId, paso]);
  await cliente.query('update sesiones set segundo_factor_at = now() where token_hash = $1', [tokenHash]);
}
/** A las cinco fallas seguidas se bloquea quince minutos. */
export async function anotarFalla(cliente: Cliente, usuarioId: string) {
  await cliente.query(`update segundos_factores set fallas = (fallas + 1) % 5, bloqueado_hasta = case when fallas = 4 then now() + interval '15 minutes' end where usuario_id = $1`, [usuarioId]);
}
export async function borrarSegundoFactor(cliente: Cliente, usuarioId: string) {
  await cliente.query('delete from segundos_factores where usuario_id = $1', [usuarioId]);
}
