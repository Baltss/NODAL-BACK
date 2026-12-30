import type pg from 'pg';

/** live: pasó a Live y no se opera más. */
export const ESTADOS_DE_IDENTIDAD = ['activa', 'inactiva', 'finalizada', 'live'] as const;
export type EstadoDeIdentidad = (typeof ESTADOS_DE_IDENTIDAD)[number];
export type Identidad = Readonly<{ id: string; nombre: string; color: string | null; estado: EstadoDeIdentidad }>;

type Cliente = pg.Pool | pg.PoolClient;

export async function identidadesActivas(cliente: Cliente, usuarioId: string): Promise<Identidad[]> {
  return (await cliente.query<Identidad>("select id, nombre, color, estado from identidades where usuario_id = $1 and baja_at is null order by estado <> 'activa', lower(nombre)", [usuarioId])).rows;
}
export async function insertarIdentidad(cliente: Cliente, usuarioId: string, nombre: string): Promise<string> {
  return (await cliente.query<{ id: string }>('insert into identidades (usuario_id, nombre) values ($1, $2) returning id', [usuarioId, nombre])).rows[0].id;
}
export async function renombrarIdentidad(cliente: Cliente, id: string, nombre: string) {
  await cliente.query('update identidades set nombre = $2 where id = $1', [id, nombre]);
}
export async function cambiarEstadoDeIdentidad(cliente: Cliente, id: string, estado: EstadoDeIdentidad) {
  await cliente.query('update identidades set estado = $2 where id = $1', [id, estado]);
}
/** No se borra: sus cuentas y trades siguen siendo suyos en la historia. */
export async function darDeBajaIdentidad(cliente: Cliente, id: string) {
  await cliente.query('update identidades set baja_at = now() where id = $1', [id]);
}

/** Una cuenta que el trader cargó a mano no la mostró ninguna PC: esto ocupa el lugar de la PC. */
export const PC_A_MANO = 'a-mano:';

/** Identidad de cada PC del usuario; las PCs personales no tienen. */
export async function identidadDeCadaPC(cliente: Cliente, usuarioId: string): Promise<Map<string, Identidad>> {
  const { rows } = await cliente.query<Identidad & { conector_id: string }>(
    `select c.id::text conector_id, i.id, i.nombre, i.color, i.estado from conectores c join identidades i on i.id = c.identidad_id where c.usuario_id = $1
     union all select $2 || id, id, nombre, color, estado from identidades where usuario_id = $1`, [usuarioId, PC_A_MANO]);
  return new Map(rows.map(({ conector_id, ...identidad }) => [conector_id, identidad]));
}
