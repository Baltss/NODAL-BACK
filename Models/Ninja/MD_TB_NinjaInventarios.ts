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

/** Cada cuenta que mostró el inventario de las PCs de un usuario, con su saldo, desde una fecha. */
export async function vistasDeCuentas(cliente: pg.Pool | pg.PoolClient, usuarioId: string, desde: string) {
  const { rows } = await cliente.query<{ cuenta: string; conexion: string; conector_id: string; at: string; saldo: number | null }>(
    `select c ->> 'accountName' cuenta, c ->> 'connectionName' conexion, i.conector_id,
            to_char(i.observado_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') at, (c ->> 'cashValue')::float8 saldo
       from ninja_inventarios i join conectores pc on pc.id = i.conector_id, jsonb_array_elements(i.cuentas) c
      where pc.usuario_id = $1 and i.observado_at >= $2
      order by i.observado_at`,
    [usuarioId, desde]
  );
  return rows;
}
