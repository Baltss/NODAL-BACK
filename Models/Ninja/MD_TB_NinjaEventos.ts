import type pg from 'pg';

export type NinjaEventoNuevo = {
  conector_id: string;
  event_id: string;
  tipo: 'execution' | 'position' | 'balance';
  cuenta: string;
  conexion: string;
  instrumento: string | null;
  ocurrido_at: string;
  recibido_at?: string;
  payload: Record<string, unknown>;
};

/**
 * Guarda eventos crudos. Los repetidos (mismo event_id en la misma PC, o la misma
 * ejecución vista desde otra PC) se ignoran por las claves únicas de la tabla.
 * Devuelve cuántos eran nuevos.
 */
export async function insertarEventos(cliente: pg.Pool | pg.PoolClient, eventos: readonly NinjaEventoNuevo[]): Promise<number> {
  if (!eventos.length) return 0;
  const { rowCount } = await cliente.query(
    `insert into ninja_eventos (conector_id, event_id, tipo, cuenta, conexion, instrumento, ocurrido_at, recibido_at, payload)
     select * from unnest($1::uuid[], $2::text[], $3::text[], $4::text[], $5::text[], $6::text[], $7::timestamptz[], $8::timestamptz[], $9::jsonb[])
     on conflict do nothing`,
    [
      eventos.map((e) => e.conector_id),
      eventos.map((e) => e.event_id),
      eventos.map((e) => e.tipo),
      eventos.map((e) => e.cuenta),
      eventos.map((e) => e.conexion),
      eventos.map((e) => e.instrumento),
      eventos.map((e) => e.ocurrido_at),
      eventos.map((e) => e.recibido_at ?? new Date().toISOString()),
      eventos.map((e) => JSON.stringify(e.payload))
    ]
  );
  return rowCount ?? 0;
}

export type NinjaEventoLeido = {
  id: number;
  conector_id: string;
  account_name: string;
  connection_name: string;
  event_type: 'execution' | 'position' | 'balance';
  instrument: string | null;
  occurred_at: string;
  payload: Record<string, unknown>;
};

/** Cuentas con eventos posteriores a un id, con cuántos y hasta cuál. */
export async function cuentasConEventos(cliente: pg.Pool | pg.PoolClient, pcs: readonly string[], desdeId: number) {
  const { rows } = await cliente.query<{ cuenta: string; eventos: number; hasta_id: number }>(
    `select cuenta, count(*)::int eventos, max(id) hasta_id from ninja_eventos where id > $2 and conector_id = any($1) group by cuenta`, [pcs, desdeId]);
  return rows;
}

/** Eventos de todas las PCs de un usuario desde una fecha, en orden de broker; con `cuentas`, solo los de esas. */
export async function eventosDeUsuario(cliente: pg.Pool | pg.PoolClient, usuarioId: string, desde: string, cuentas?: readonly string[]): Promise<NinjaEventoLeido[]> {
  const { rows } = await cliente.query<NinjaEventoLeido>(
    `select e.id, e.conector_id, e.cuenta account_name, e.conexion connection_name, e.tipo event_type, e.instrumento instrument,
            to_char(e.ocurrido_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') occurred_at, e.payload
       from ninja_eventos e join conectores c on c.id = e.conector_id
      where c.usuario_id = $1 and e.ocurrido_at >= $2${cuentas ? ' and e.cuenta = any($3)' : ''}
      order by e.ocurrido_at, e.id`,
    cuentas ? [usuarioId, desde, cuentas] : [usuarioId, desde]
  );
  return rows;
}
