import type pg from 'pg';

type Cliente = pg.Pool | pg.PoolClient;
export type Usuario = { id: string; nombre: string; email: string; rol: 'master' | 'admin' | 'trader' };

/** El usuario activo de esa cuenta de Google. La primera vez se lo reconoce por el correo y queda vinculado. */
export async function usuarioDeGoogle(cliente: Cliente, googleId: string, email: string): Promise<Usuario | null> {
  const { rows } = await cliente.query<Usuario>(
    `update usuarios set google_id = $1
      where estado = 'activo' and (google_id = $1 or (google_id is null and lower(email) = lower($2)
        and not exists (select 1 from usuarios u where u.google_id = $1)))
      returning id, nombre, email, rol`, [googleId, email]);
  return rows[0] ?? null;
}

export async function insertarSesion(cliente: Cliente, tokenHash: string, usuarioId: string, expiraAt: string) {
  await cliente.query('delete from sesiones where usuario_id = $1 and expira_at < now()', [usuarioId]);
  await cliente.query('insert into sesiones (token_hash, usuario_id, expira_at) values ($1, $2, $3)', [tokenHash, usuarioId, expiraAt]);
}

/** Quién es el dueño de la sesión. Un usuario revocado queda afuera en el acto. */
export async function usuarioDeSesion(cliente: Cliente, tokenHash: string): Promise<Usuario | null> {
  const { rows } = await cliente.query<Usuario>(
    `select u.id, u.nombre, u.email, u.rol from sesiones s join usuarios u on u.id = s.usuario_id
      where s.token_hash = $1 and s.expira_at > now() and u.estado = 'activo'`, [tokenHash]);
  return rows[0] ?? null;
}

export async function borrarSesion(cliente: Cliente, tokenHash: string) {
  await cliente.query('delete from sesiones where token_hash = $1', [tokenHash]);
}

/** Comisión acordada, en centésimos de punto; null: sin acuerdo. */
export async function comisionDeUsuario(cliente: Cliente, usuarioId: string): Promise<number | null> {
  return (await cliente.query<{ comision_bps: number | null }>('select comision_bps from usuarios where id = $1', [usuarioId])).rows[0]?.comision_bps ?? null;
}

export async function usuariosActivos(cliente: Cliente) {
  return (await cliente.query<Usuario>(`select id, nombre, email, rol from usuarios where estado = 'activo' order by email`)).rows;
}
