import type pg from 'pg';
import type { Billetera, MovimientoCargado } from '../../Domain/Billeteras/armar-billeteras';

type Cliente = pg.Pool | pg.PoolClient;

/** Todas, también las dadas de baja: sus movimientos siguen contando en los meses que pasaron. */
export async function billeterasDeUsuario(cliente: Cliente, usuarioId: string): Promise<Billetera[]> {
  return (await cliente.query<Billetera>('select id, nombre, baja_at is null activa from billeteras where usuario_id = $1 order by lower(nombre)', [usuarioId])).rows;
}

export async function movimientosDeUsuario(cliente: Cliente, usuarioId: string): Promise<MovimientoCargado[]> {
  const { rows } = await cliente.query<Omit<MovimientoCargado, 'at' | 'centavos' | 'comisionCentavos'> & { at: Date; centavos: string; comision: string }>(
    `select m.id, m.billetera_id billetera, m.tipo, m.centavos, m.destino_id destino, m.comision_centavos comision, m.at, m.nota
       from movimientos_billetera m join billeteras b on b.id = m.billetera_id where b.usuario_id = $1 and m.anulado_at is null order by m.at, m.creado_at`, [usuarioId]);
  return rows.map(({ comision, ...m }) => ({ ...m, at: m.at.toISOString(), centavos: Number(m.centavos), comisionCentavos: Number(comision) }));
}

export async function insertarBilletera(cliente: Cliente, usuarioId: string, nombre: string): Promise<string> {
  return (await cliente.query<{ id: string }>('insert into billeteras (usuario_id, nombre) values ($1, $2) returning id', [usuarioId, nombre])).rows[0].id;
}
export async function renombrarBilletera(cliente: Cliente, id: string, nombre: string) {
  await cliente.query('update billeteras set nombre = $2 where id = $1', [id, nombre]);
}
export async function darDeBajaBilletera(cliente: Cliente, id: string) {
  await cliente.query('update billeteras set baja_at = now() where id = $1', [id]);
}

export async function insertarMovimiento(cliente: Cliente, autorId: string, m: Omit<MovimientoCargado, 'id'>) {
  await cliente.query(
    `insert into movimientos_billetera (billetera_id, tipo, centavos, destino_id, comision_centavos, at, nota, autor_id) values ($1, $2, $3, $4, $5, $6, $7, $8)`,
    [m.billetera, m.tipo, m.centavos, m.destino, m.comisionCentavos, m.at, m.nota, autorId]);
}
/** No se borran: queda el registro. */
export async function anularMovimientos(cliente: Cliente, ids: readonly string[]) {
  await cliente.query('update movimientos_billetera set anulado_at = now() where id = any($1)', [ids]);
}
