import type pg from 'pg';

export type Identidad = Readonly<{ id: string; nombre: string; color: string | null }>;

/** Identidad de cada PC del usuario; las PCs personales no tienen. */
export async function identidadDeCadaPC(cliente: pg.Pool | pg.PoolClient, usuarioId: string): Promise<Map<string, Identidad>> {
  const { rows } = await cliente.query<Identidad & { conector_id: string }>(
    `select c.id conector_id, i.id, i.nombre, i.color from conectores c join identidades i on i.id = c.identidad_id where c.usuario_id = $1`, [usuarioId]);
  return new Map(rows.map(({ conector_id, ...identidad }) => [conector_id, identidad]));
}
