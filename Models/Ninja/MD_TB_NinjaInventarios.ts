import type pg from 'pg';

export type NinjaInventarioNuevo = {
  conector_id: string;
  event_id: string;
  observado_at: string;
  recibido_at?: string;
  cuentas: unknown[];
};

/** Guarda snapshots de inventario; un event_id repetido en la misma PC se ignora. */
export async function insertarInventarios(cliente: pg.Pool | pg.PoolClient, inventarios: readonly NinjaInventarioNuevo[]): Promise<number> {
  if (!inventarios.length) return 0;
  const { rowCount } = await cliente.query(
    `insert into ninja_inventarios (conector_id, event_id, observado_at, recibido_at, cuentas)
     select * from unnest($1::uuid[], $2::text[], $3::timestamptz[], $4::timestamptz[], $5::jsonb[])
     on conflict do nothing`,
    [
      inventarios.map((i) => i.conector_id),
      inventarios.map((i) => i.event_id),
      inventarios.map((i) => i.observado_at),
      inventarios.map((i) => i.recibido_at ?? new Date().toISOString()),
      inventarios.map((i) => JSON.stringify(i.cuentas))
    ]
  );
  return rowCount ?? 0;
}
