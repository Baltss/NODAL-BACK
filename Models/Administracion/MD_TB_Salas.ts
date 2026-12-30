import type pg from 'pg';
import type { Guardado, Miembro, Sala } from '../../Domain/Administracion/revisar-cambio-de-sala';

type Cliente = pg.Pool | pg.PoolClient;

export async function todasLasSalas(cliente: Cliente): Promise<Sala[]> {
  return (await cliente.query<Sala>('select id, nombre, admin_id from salas order by lower(nombre)')).rows;
}
/** Todos los usuarios bloqueados: mientras se reordena, nadie pierde el acceso ni cambia de sala. */
export async function bloquearEstructura(cliente: pg.PoolClient) {
  const usuarios = (await cliente.query<Miembro & { rol: 'master' | 'trader' }>('select id, nombre, rol, estado, sala_id from usuarios order by id for update')).rows;
  return { usuarios, salas: await todasLasSalas(cliente) };
}
export async function guardarSala(cliente: Cliente, { id, nombre, admin_id }: NonNullable<Guardado['sala']>) {
  if (id) await cliente.query('update salas set nombre = $2, admin_id = $3 where id = $1', [id, nombre, admin_id]);
  else await cliente.query('insert into salas (nombre, admin_id) values ($1, $2)', [nombre, admin_id]);
}
/** Los que quedaban adentro ya no tienen acceso: si vuelven, van directo con NODAL. */
export async function borrarSala(cliente: Cliente, id: string) {
  await cliente.query('update usuarios set sala_id = null where sala_id = $1', [id]);
  await cliente.query('delete from salas where id = $1', [id]);
}
export async function moverASala(cliente: Cliente, { usuario, sala }: NonNullable<Guardado['mover']>) {
  await cliente.query('update usuarios set sala_id = $2 where id = $1', [usuario, sala]);
}
