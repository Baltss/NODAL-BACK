import type pg from 'pg';

type Cliente = pg.Pool | pg.PoolClient;

/** Un cambio de administración: quién lo hizo, sobre quién, y qué había antes y después. */
export async function auditarAdministracion(cliente: Cliente, autorId: string, tipo: string, personaId: string, datos: { antes?: object; despues?: object }) {
  await cliente.query('insert into auditoria (usuario_id, accion, objetivo, datos) values ($1, $2, $3, $4)', [autorId, `admin:${tipo}`, personaId, JSON.stringify(datos)]);
}

export async function historialDeAdministracion(cliente: Cliente) {
  const { rows } = await cliente.query<{ id: number; tipo: string; at: Date; autor: string; persona: string; datos: { antes?: object; despues?: object } }>(
    `select a.id, substr(a.accion, 7) tipo, a.creado_at at, autor.nombre autor, persona.nombre persona, a.datos
       from auditoria a join usuarios autor on autor.id = a.usuario_id join usuarios persona on persona.id::text = a.objetivo
      where a.accion like 'admin:%' order by a.id desc limit 500`);
  return rows;
}
