import type pg from 'pg';
import type { Instalacion } from '../../Domain/Conectores/estado-de-conectores';

type Cliente = pg.Pool | pg.PoolClient;
/** Qué instala el código. Uno no sirve para el otro. */
export type ParaQue = 'conector' | 'mimical';

/** Usa un código de enlace (una sola vez, vigente, de un usuario activo). Devuelve a quién pertenece. */
export async function canjearCodigo(cliente: Cliente, codigoHash: string, para: ParaQue = 'conector') {
  const { rows } = await cliente.query<{ usuario_id: string; identidad_id: string | null }>(
    `update codigos_enlace c set usado_at = now()
       from usuarios u
      where c.codigo_hash = $1 and c.para = $2 and c.usado_at is null and c.expira_at > now() and u.id = c.usuario_id and u.estado = 'activo'
      returning c.usuario_id, c.identidad_id`,
    [codigoHash, para]
  );
  return rows[0] ?? null;
}

export async function insertarCodigo(cliente: Cliente, codigoHash: string, usuarioId: string, identidadId: string | null, expiraAt: string, para: ParaQue) {
  await cliente.query(`insert into codigos_enlace (codigo_hash, usuario_id, identidad_id, expira_at, para) values ($1, $2, $3, $4, $5)`,
    [codigoHash, usuarioId, identidadId, expiraAt, para]);
}

/** Para quién es un código que todavía se puede usar. */
export async function codigoVigente(cliente: Cliente, codigoHash: string, para: ParaQue) {
  return (await cliente.query<{ identidad_id: string | null }>('select identidad_id from codigos_enlace where codigo_hash = $1 and para = $2 and usado_at is null and expira_at > now()', [codigoHash, para])).rows[0] ?? null;
}

/** Las PCs de una identidad dejan de poder mandar datos, y los instaladores que no se usaron dejan de servir. */
export async function revocarConectoresDeIdentidad(cliente: Cliente, identidadId: string) {
  await cliente.query('update conectores set revocado_at = now() where identidad_id = $1 and revocado_at is null', [identidadId]);
  await cliente.query('update codigos_enlace set usado_at = now() where identidad_id = $1 and usado_at is null', [identidadId]);
}

export async function insertarConector(cliente: Cliente, usuarioId: string, identidadId: string | null, version: string) {
  const { rows } = await cliente.query<{ id: string }>(
    `insert into conectores (usuario_id, identidad_id, version, ultima_senal_at) values ($1, $2, $3, now()) returning id`,
    [usuarioId, identidadId, version]
  );
  return rows[0].id;
}

export type HashesDeSesion = { accessHash: string; accessExpiraAt: string; refreshHash: string; refreshExpiraAt: string };

/** Una sesión por PC: vincular de nuevo reemplaza la anterior. */
export async function guardarSesion(cliente: Cliente, conectorId: string, s: HashesDeSesion) {
  await cliente.query(
    `insert into conector_sesiones (conector_id, access_hash, access_expira_at, refresh_hash, refresh_expira_at) values ($1, $2, $3, $4, $5)
     on conflict (conector_id) do update set access_hash = excluded.access_hash, access_expira_at = excluded.access_expira_at,
       refresh_hash = excluded.refresh_hash, refresh_expira_at = excluded.refresh_expira_at`,
    [conectorId, s.accessHash, s.accessExpiraAt, s.refreshHash, s.refreshExpiraAt]
  );
}

/** Rota el acceso con un refresh vigente; el refresh y su vencimiento se conservan (una respuesta perdida se puede reintentar). */
export async function renovarAcceso(cliente: Cliente, refreshHash: string, accessHash: string, accessExpiraAt: string) {
  const { rows } = await cliente.query<{ conector_id: string; refresh_expira_at: Date }>(
    `update conector_sesiones s set access_hash = $2, access_expira_at = $3
       from conectores c
      where s.refresh_hash = $1 and s.refresh_expira_at > now() and c.id = s.conector_id and c.revocado_at is null
      returning s.conector_id, s.refresh_expira_at`,
    [refreshHash, accessHash, accessExpiraAt]
  );
  return rows[0] ?? null;
}

export async function conectorPorAcceso(cliente: Cliente, accessHash: string) {
  const { rows } = await cliente.query<{ id: string; usuario_id: string }>(
    `select c.id, c.usuario_id from conector_sesiones s join conectores c on c.id = s.conector_id
      where s.access_hash = $1 and s.access_expira_at > now() and c.revocado_at is null`,
    [accessHash]
  );
  return rows[0] ?? null;
}

export async function registrarSenal(cliente: Cliente, conectorId: string, version: string | null) {
  await cliente.query(`update conectores set ultima_senal_at = now(), version = coalesce($2, version) where id = $1`, [conectorId, version]);
}

export async function asignarIdentidad(cliente: Cliente, conectorId: string, identidadId: string | null) {
  await cliente.query(`update conectores set identidad_id = $2 where id = $1`, [conectorId, identidadId]);
}

/** Guarda un evento de telemetría. Devuelve si quedó guardado y, si ya existía con ese id, si era idéntico. */
export async function guardarEventoTelemetria(cliente: Cliente, e: {
  conectorId: string; eventId: string; tipo: string; cuenta: string; conexion: string; instrumento: string | null; ocurridoAt: string; payload: object;
}): Promise<'nuevo' | 'repetido' | 'distinto'> {
  const payload = JSON.stringify(e.payload);
  const nuevo = await cliente.query(
    `insert into ninja_eventos (conector_id, event_id, tipo, cuenta, conexion, instrumento, ocurrido_at, payload)
     values ($1, $2, $3, $4, $5, $6, $7, $8) on conflict do nothing`,
    [e.conectorId, e.eventId, e.tipo, e.cuenta, e.conexion, e.instrumento, e.ocurridoAt, payload]
  );
  if (nuevo.rowCount) return 'nuevo';
  const { rows } = await cliente.query<{ igual: boolean }>(
    `select payload = $3::jsonb igual from ninja_eventos where conector_id = $1 and event_id = $2`, [e.conectorId, e.eventId, payload]);
  // Sin fila con ese id: es la misma ejecución que ya mandó otra PC (un solo hecho).
  return !rows[0] || rows[0].igual ? 'repetido' : 'distinto';
}

/** Todas las instalaciones vigentes de un usuario, con su identidad y su última señal. */
export async function instalacionesDeUsuario(cliente: Cliente, usuarioId: string): Promise<Instalacion[]> {
  const { rows } = await cliente.query<{ id: string; version: string | null; ultima_senal_at: Date | null; creado_at: Date; identidad: Instalacion['identidad'] }>(
    `select c.id, c.version, c.ultima_senal_at, c.creado_at, case when i.id is not null then json_build_object('id', i.id, 'nombre', i.nombre, 'color', i.color, 'estado', i.estado) end identidad
       from conectores c left join identidades i on i.id = c.identidad_id where c.usuario_id = $1 and c.revocado_at is null`, [usuarioId]);
  return rows.map((r) => ({ id: r.id, identidad: r.identidad, version: r.version, ultimaSenalAt: r.ultima_senal_at?.toISOString() ?? null, creadoAt: r.creado_at.toISOString() }));
}

/** PCs de un usuario y la identidad de cada una (vacía si es la personal). */
export async function pcsDeUsuario(cliente: Cliente, usuarioId: string): Promise<Map<string, string>> {
  const { rows } = await cliente.query<{ id: string; de: string }>(`select id, coalesce(identidad_id::text, '') de from conectores where usuario_id = $1`, [usuarioId]);
  return new Map(rows.map((r) => [r.id, r.de]));
}
