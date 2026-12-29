import type pg from 'pg';

type Cliente = pg.Pool | pg.PoolClient;

/** Reemplaza al que tuviera esa persona. */
export async function insertarMimical(cliente: pg.PoolClient, m: { usuarioId: string; identidadId: string | null; clave: string; tokenHash: string; version: string }) {
  await cliente.query('update mimical_instalaciones set revocado_at = now() where usuario_id = $1 and identidad_id is not distinct from $2 and revocado_at is null', [m.usuarioId, m.identidadId]);
  return (await cliente.query<{ id: string }>('insert into mimical_instalaciones (usuario_id, identidad_id, clave, token_hash, version) values ($1, $2, $3, $4, $5) returning id',
    [m.usuarioId, m.identidadId, m.clave, m.tokenHash, m.version])).rows[0].id;
}

/** Anota la señal y la versión. null si no está vinculado. */
export async function validarMimical(cliente: Cliente, tokenHash: string, clave: string, version: string | null) {
  const { rows } = await cliente.query<{ usuario_id: string; identidad_id: string | null }>(
    `update mimical_instalaciones set ultima_senal_at = now(), version = coalesce($3, version)
      where token_hash = $1 and clave = $2 and revocado_at is null returning usuario_id, identidad_id`, [tokenHash, clave, version]);
  return rows[0] ?? null;
}

export async function mimicalDeUsuario(cliente: Cliente, usuarioId: string) {
  return (await cliente.query<{ identidad_id: string | null; version: string; ultima_senal_at: Date }>(
    'select identidad_id, version, ultima_senal_at from mimical_instalaciones where usuario_id = $1 and revocado_at is null', [usuarioId])).rows;
}

export async function revocarMimicalDeIdentidad(cliente: Cliente, identidadId: string) {
  await cliente.query('update mimical_instalaciones set revocado_at = now() where identidad_id = $1 and revocado_at is null', [identidadId]);
}

/** Quién usa el programa y si su cuenta de NODAL sigue activa. */
export async function duenioDeMimical(cliente: Cliente, usuarioId: string, identidadId: string | null) {
  return (await cliente.query<{ nombre: string; activo: boolean }>(
    `select coalesce(i.nombre, u.nombre) nombre, u.estado = 'activo' activo from usuarios u left join identidades i on i.id = $2 where u.id = $1`, [usuarioId, identidadId])).rows[0];
}
