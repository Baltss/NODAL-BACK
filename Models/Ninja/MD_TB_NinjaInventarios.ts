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

export type VistaDeCuenta = Readonly<{ cuenta: string; conexion: string; conector_id: string; de: string; veces: number; at: string; saldo: number | null }>;

/**
 * La primera y la última vez que cada PC mostró cada cuenta (dos filas por cuenta y PC), en orden.
 * Es todo lo que hace falta saber del inventario; traer cada lectura eran cientos de miles de filas.
 */
export async function vistasDeCuentas(cliente: pg.Pool | pg.PoolClient, usuarioId: string, desde: string): Promise<VistaDeCuenta[]> {
  const { rows } = await cliente.query<{ cuenta: string; conexion: string; conector_id: string; de: string; veces: number; primera: string; ultima: string; saldo_primero: number | null; saldo_ultimo: number | null }>(
    `select c ->> 'accountName' cuenta, (array_agg(c ->> 'connectionName' order by i.observado_at desc))[1] conexion, i.conector_id, coalesce(min(pc.identidad_id::text), '') de, count(*)::int veces,
            to_char(min(i.observado_at) at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') primera,
            to_char(max(i.observado_at) at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') ultima,
            (array_agg(s.saldo order by i.observado_at) filter (where s.saldo > 0))[1] saldo_primero,
            (array_agg(s.saldo order by i.observado_at desc) filter (where s.saldo > 0))[1] saldo_ultimo
       from ninja_inventarios i join conectores pc on pc.id = i.conector_id, jsonb_array_elements(i.cuentas) c,
            lateral (select case when jsonb_typeof(c -> 'cashValue') = 'number' then (c ->> 'cashValue')::float8 end saldo) s
      where pc.usuario_id = $1 and i.observado_at >= $2
      group by 1, 3`,
    [usuarioId, desde]
  );
  return rows.flatMap(({ primera, ultima, saldo_primero, saldo_ultimo, ...v }) => [{ ...v, at: primera, saldo: saldo_primero }, { ...v, at: ultima, saldo: saldo_ultimo }])
    .sort((a, b) => a.at.localeCompare(b.at));
}
