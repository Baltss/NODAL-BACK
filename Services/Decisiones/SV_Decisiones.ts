import type pg from 'pg';
import { validarDecision, type Decision } from '../../Domain/Decisiones/aplicar-decisiones';
import { db, transaccion } from '../../DataBase/db';
import { ErrorApp } from '../../Middlewares/errores';
import { anularDecisiones, insertarDecision } from '../../Models/Decisiones/MD_TB_Decisiones';
import { periodosCerrados } from '../../Models/Cierres/MD_TB_Cierres';
import { datosDeNinja } from '../Titular/SV_DatosDeNinja';
import { cargarTitular, estadoDelTitular, type Titular } from '../Titular/SV_Titular';

/**
 * Registra decisiones del trader sobre sus incidencias, todas o ninguna (el modal de precios
 * manda todas las cuentas juntas). Cada una se valida contra el estado vigente: la incidencia
 * tiene que estar abierta y la solución tiene que ser una de las que ofrece.
 */
export async function registrarDecisiones(pool: pg.Pool, usuarioId: string, autorId: string, decisiones: readonly Decision[], ahora = new Date()) {
  if (!decisiones.length) throw new ErrorApp(422, 'DECISION_INVALIDA', 'No hay nada para registrar.');
  if (new Set(decisiones.map((d) => d.clave)).size !== decisiones.length) throw new ErrorApp(422, 'DECISION_INVALIDA', 'Hay dos decisiones para lo mismo.');
  const { incidencias } = await estadoDelTitular(pool, usuarioId, ahora);
  const vigentes = incidencias.filter((i) => i.estado !== 'resuelta');
  // El momento del punto de partida lo fija el servidor: es cuando el trader lo confirma.
  const finales = decisiones.map((d) => d.solucion === 'confirmar_punto_de_partida' ? { ...d, datos: { ...d.datos, at: ahora.toISOString() } } : d);
  for (const d of finales) {
    const error = validarDecision(vigentes, d);
    if (error) throw new ErrorApp(422, 'DECISION_INVALIDA', `${d.clave}: ${error}`);
  }
  await transaccion(async (cliente) => {
    for (const d of finales) {
      await insertarDecision(cliente, usuarioId, autorId, d);
      await cliente.query(`insert into auditoria (usuario_id, accion, objetivo, datos) values ($1, 'decision', $2, $3)`, [autorId, d.clave, JSON.stringify(d)]);
    }
  });
}

/** Lo que resulta de revisar cambios: las decisiones a guardar y las que reemplazan; con un error no se guarda nada. */
export type CambiosRevisados = Readonly<{ errores: readonly string[]; decisiones: readonly Decision[]; anular: readonly string[] }>;

/** Hace algo con el titular bloqueado y lo audita: dos cambios a la vez no se pisan. `hacer` devuelve sobre qué fue. */
export async function conTitularBloqueado(usuarioId: string, autorId: string, accion: string, cambios: unknown, hacer: (cliente: pg.PoolClient, t: Titular, cerrados: ReadonlySet<string>) => Promise<string | undefined>, ahora: Date) {
  const datos = await datosDeNinja(db(), usuarioId, ahora);
  await transaccion(async (cliente) => {
    await cliente.query('select 1 from usuarios where id = $1 for no key update', [usuarioId]);
    const objetivo = await hacer(cliente, await cargarTitular(cliente, usuarioId, datos, ahora), await periodosCerrados(cliente, usuarioId));
    await cliente.query(`insert into auditoria (usuario_id, accion, objetivo, datos) values ($1, $2, $3, $4)`, [autorId, accion, objetivo, JSON.stringify({ titular: usuarioId, cambios })]);
  });
}

/** Con un error no se guarda nada; dice el primero. */
export function rechazarErrores(errores: readonly string[]) {
  if (errores.length) throw new ErrorApp(422, 'CAMBIO_INVALIDO', errores.length > 1 ? `${errores[0]} (Y ${errores.length - 1} más.)` : errores[0]);
}

/** Revisa y guarda decisiones juntas, todas o ninguna. */
export const guardarCambios = (usuarioId: string, autorId: string, accion: string, cambios: unknown, revisar: (t: Titular, cerrados: ReadonlySet<string>) => CambiosRevisados, ahora: Date) =>
  conTitularBloqueado(usuarioId, autorId, accion, cambios, async (cliente, titular, cerrados) => {
    const { errores, decisiones, anular } = revisar(titular, cerrados);
    rechazarErrores(errores);
    await anularDecisiones(cliente, usuarioId, anular);
    for (const d of decisiones) await insertarDecision(cliente, usuarioId, autorId, d);
    return anular[0];
  }, ahora);
