import type pg from 'pg';
import type { Decision } from '../../Domain/Decisiones/aplicar-decisiones';
import { db, transaccion } from '../../DataBase/db';
import { ErrorApp } from '../../Middlewares/errores';
import { anularDecisiones, insertarDecision } from '../../Models/Decisiones/MD_TB_Decisiones';
import { periodosCerrados } from '../../Models/Cierres/MD_TB_Cierres';
import { datosDeNinja } from '../Titular/SV_DatosDeNinja';
import { cargarTitular, type Titular } from '../Titular/SV_Titular';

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
export const guardarCambios = (usuarioId: string, autorId: string, accion: string, cambios: unknown, revisar: (t: Titular, cerrados: ReadonlySet<string>) => CambiosRevisados, ahora: Date,
  /** Lo que hay que hacer además, en la misma transacción. */ despues?: (cliente: pg.PoolClient, t: Titular) => Promise<void>) =>
  conTitularBloqueado(usuarioId, autorId, accion, cambios, async (cliente, titular, cerrados) => {
    const { errores, decisiones, anular } = revisar(titular, cerrados);
    rechazarErrores(errores);
    await anularDecisiones(cliente, usuarioId, anular);
    for (const d of decisiones) await insertarDecision(cliente, usuarioId, autorId, d);
    await despues?.(cliente, titular);
    return anular[0];
  }, ahora);
