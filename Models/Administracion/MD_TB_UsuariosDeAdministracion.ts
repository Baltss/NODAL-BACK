import type pg from 'pg';
import type { UsuarioAdministrado } from '../../Domain/Administracion/revisar-cambio-de-usuario';

type Cliente = pg.Pool | pg.PoolClient;

/** Todos, con la última señal de cualquiera de sus PCs. */
export async function todosLosUsuarios(cliente: Cliente) {
  const { rows } = await cliente.query<UsuarioAdministrado & { email: string; creado_at: Date; solicitado_at: Date; sala_id: string | null; rehacer_partida_at: Date | null; ultimo_cierre: string | null; ultima_senal_at: Date | null; pcs: number; identidades: number }>(
    `select u.id, u.nombre, u.email, u.rol, u.estado, u.sala_id, u.rehacer_partida_at, u.creado_at, u.solicitado_at,
            (select max(c.periodo) from cierres c where c.usuario_id = u.id and c.reabierto_at is null) ultimo_cierre,
            (select max(c.ultima_senal_at) from conectores c where c.usuario_id = u.id and c.revocado_at is null) ultima_senal_at,
            (select count(*)::int from conectores c where c.usuario_id = u.id and c.revocado_at is null) pcs,
            (select count(*)::int from identidades i where i.usuario_id = u.id and i.baja_at is null) identidades
       from usuarios u order by lower(u.nombre), u.id`);
  return rows;
}

/** El que se cambia y todos los Admin Master, bloqueados: dos no pueden sacarse el rol entre sí a la vez. */
export async function bloquearUsuarios(cliente: pg.PoolClient, usuarioId: string) {
  return (await cliente.query<UsuarioAdministrado>(`select id, nombre, rol, estado from usuarios where id = $1 or rol = 'master' order by id for update`, [usuarioId])).rows;
}
export async function guardarUsuario(cliente: Cliente, u: UsuarioAdministrado) {
  await cliente.query('update usuarios set nombre = $2, rol = $3, estado = $4 where id = $1', [u.id, u.nombre, u.rol, u.estado]);
}
/** Sus sesiones y sus PCs dejan de servir. Mimical no se toca: pregunta si el usuario está activo. */
export async function cortarAccesos(cliente: Cliente, usuarioId: string) {
  await cliente.query('delete from sesiones where usuario_id = $1', [usuarioId]);
  await cliente.query('update conectores set revocado_at = now() where usuario_id = $1 and revocado_at is null', [usuarioId]);
  await cliente.query('update codigos_enlace set usado_at = now() where usuario_id = $1 and usado_at is null', [usuarioId]);
}
