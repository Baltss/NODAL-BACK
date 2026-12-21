import type pg from 'pg';
import { validarDecision, type Decision } from '../../Domain/Decisiones/aplicar-decisiones';
import { transaccion } from '../../DataBase/db';
import { ErrorApp } from '../../Middlewares/errores';
import { insertarDecision } from '../../Models/Decisiones/MD_TB_Decisiones';
import { estadoDelTitular } from '../Titular/SV_Titular';

/**
 * Registra la decisión del trader sobre una incidencia. Se valida contra el estado vigente:
 * la incidencia tiene que existir y la solución tiene que ser una de las que ofrece.
 */
export async function registrarDecision(pool: pg.Pool, usuarioId: string, autorId: string, desde: string, decision: Decision) {
  const { incidencias } = await estadoDelTitular(pool, usuarioId, desde);
  const vigentes = incidencias.filter((i) => i.estado !== 'resuelta');
  const error = validarDecision(vigentes, decision);
  if (error) throw new ErrorApp(422, 'DECISION_INVALIDA', error);
  await transaccion(async (cliente) => {
    await insertarDecision(cliente, usuarioId, autorId, decision);
    await cliente.query(`insert into auditoria (usuario_id, accion, objetivo, datos) values ($1, 'decision', $2, $3)`,
      [autorId, decision.clave, JSON.stringify(decision)]);
  });
}
