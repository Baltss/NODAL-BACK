import type pg from 'pg';
import type { MesCerrado, ResumenFijo } from '../../Domain/Periodos/cierres';

type Cliente = pg.Pool | pg.PoolClient;

export type Cierre = { id: string; usuario_id: string; periodo: string; version: number; resumen: ResumenFijo; pendientes: number; nota: string | null; cerrado_at: Date; por: string; reabierto_at: Date | null; reabierto_por: string | null; motivo_reapertura: string | null };
const CAMPOS = `c.id, c.usuario_id, c.periodo, c.version, c.resumen, c.incidencias_abiertas pendientes, c.nota, c.cerrado_at, p.nombre por, c.reabierto_at, r.nombre reabierto_por, c.motivo_reapertura
  from cierres c join usuarios p on p.id = c.cerrado_por left join usuarios r on r.id = c.reabierto_por`;

export async function insertarCierre(cliente: Cliente, usuarioId: string, autorId: string, c: { periodo: string; resumen: ResumenFijo; detalle: object | null; pendientes: number; nota: string | null }) {
  await cliente.query(
    `insert into cierres (usuario_id, periodo, version, resumen, detalle, incidencias_abiertas, nota, cerrado_por)
     select $1::uuid, $2::text, coalesce(max(version), 0) + 1, $3::jsonb, $4::jsonb, $5::int, $6::text, $7::uuid from cierres where usuario_id = $1 and periodo = $2`,
    [usuarioId, c.periodo, JSON.stringify(c.resumen), c.detalle && JSON.stringify(c.detalle), c.pendientes, c.nota, autorId]);
}
export async function reabrirCierre(cliente: Cliente, usuarioId: string, autorId: string, periodo: string, motivo: string) {
  await cliente.query('update cierres set reabierto_at = now(), reabierto_por = $3, motivo_reapertura = $4 where usuario_id = $1 and periodo = $2 and reabierto_at is null', [usuarioId, periodo, autorId, motivo]);
}

/** Los que valen hoy, sin el detalle. */
export async function mesesCerrados(cliente: Cliente, usuarioId: string): Promise<MesCerrado[]> {
  return (await cliente.query<MesCerrado>('select periodo, resumen from cierres where usuario_id = $1 and reabierto_at is null order by periodo', [usuarioId])).rows;
}
export const periodosCerrados = async (cliente: Cliente, usuarioId: string) => new Set((await mesesCerrados(cliente, usuarioId)).map((c) => c.periodo));

export async function detalleDelCierre<T>(cliente: Cliente, usuarioId: string, periodo: string): Promise<T | null> {
  return (await cliente.query<{ detalle: T | null }>('select detalle from cierres where usuario_id = $1 and periodo = $2 and reabierto_at is null', [usuarioId, periodo])).rows[0]?.detalle ?? null;
}

/** Todas las versiones de un mes, también las reabiertas; lo último arriba. */
export async function cierresDelPeriodo(cliente: Cliente, periodo: string): Promise<Cierre[]> {
  return (await cliente.query<Cierre>(`select ${CAMPOS} where c.periodo = $1 order by c.version desc`, [periodo])).rows;
}
export async function cierrePorId<T>(cliente: Cliente, id: string): Promise<(Cierre & { trader: string; detalle: T | null }) | null> {
  return (await cliente.query<Cierre & { trader: string; detalle: T | null }>(`select u.nombre trader, c.detalle, ${CAMPOS} join usuarios u on u.id = c.usuario_id where c.id = $1`, [id])).rows[0] ?? null;
}
