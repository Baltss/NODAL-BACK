import type pg from 'pg';
import { validarDecision, type Decision } from '../../Domain/Decisiones/aplicar-decisiones';
import { transaccion } from '../../DataBase/db';
import { ErrorApp } from '../../Middlewares/errores';
import { insertarDecision } from '../../Models/Decisiones/MD_TB_Decisiones';
import { estadoDelTitular } from '../Titular/SV_Titular';

/**
 * Registra decisiones del trader sobre sus incidencias, todas o ninguna (el modal de precios
 * manda todas las cuentas juntas). Cada una se valida contra el estado vigente: la incidencia
 * tiene que estar abierta y la solución tiene que ser una de las que ofrece.
 */
export async function registrarDecisiones(pool: pg.Pool, usuarioId: string, autorId: string, desde: string, decisiones: readonly Decision[], ahora = new Date()) {
  if (!decisiones.length) throw new ErrorApp(422, 'DECISION_INVALIDA', 'No hay nada para registrar.');
  if (new Set(decisiones.map((d) => d.clave)).size !== decisiones.length) throw new ErrorApp(422, 'DECISION_INVALIDA', 'Hay dos decisiones para lo mismo.');
  const { incidencias } = await estadoDelTitular(pool, usuarioId, desde, ahora);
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
