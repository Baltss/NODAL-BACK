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
