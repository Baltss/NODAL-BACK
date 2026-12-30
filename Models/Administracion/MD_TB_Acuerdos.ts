import type pg from 'pg';
import type { Acuerdo } from '../../Domain/Administracion/acuerdo';

type Cliente = pg.Pool | pg.PoolClient;

const leer = (cliente: Cliente, donde: string, valores: unknown[]) => cliente.query<Acuerdo & { usuario: string }>(
  `select a.usuario_id usuario, a.desde, a.trader_bps "traderBps",
          coalesce((select json_agg(json_build_object('admin', x.admin_id, 'bps', x.bps) order by x.admin_id) from acuerdos_admins x where x.usuario_id = a.usuario_id and x.desde = a.desde), '[]') admins
     from acuerdos a ${donde} order by a.desde`, valores).then((r) => r.rows);

export const acuerdosDeUsuario = (cliente: Cliente, usuarioId: string): Promise<Acuerdo[]> => leer(cliente, 'where a.usuario_id = $1', [usuarioId]);
export const todosLosAcuerdos = (cliente: Cliente) => leer(cliente, '', []);

/** Reemplaza el de ese mes, si había. */
export async function guardarAcuerdo(cliente: Cliente, { usuario, desde, traderBps, admins }: Acuerdo & { usuario: string }) {
  await cliente.query('delete from acuerdos where usuario_id = $1 and desde = $2', [usuario, desde]);
  await cliente.query('insert into acuerdos (usuario_id, desde, trader_bps) values ($1, $2, $3)', [usuario, desde, traderBps]);
  for (const a of admins) await cliente.query('insert into acuerdos_admins (usuario_id, desde, admin_id, bps) values ($1, $2, $3, $4)', [usuario, desde, a.admin, a.bps]);
}
