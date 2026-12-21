import type pg from 'pg';
import { periodoDe } from '../../Domain/Periodos/periodo';
import { ErrorApp } from '../../Middlewares/errores';
import { insertarCierre } from '../../Models/Cierres/MD_TB_Cierres';
import { estadoDelTitular } from '../Titular/SV_Titular';

/**
 * Cierra un mes ya terminado: guarda el resumen tal como está. No bloquea por incidencias
 * abiertas; las deja anotadas en el cierre para que se vean.
 */
export async function cerrarPeriodo(pool: pg.Pool, usuarioId: string, autorId: string, periodo: string, desde: string, ahora = new Date()) {
  if (!/^\d{4}-\d{2}$/.test(periodo)) throw new ErrorApp(422, 'PERIODO_INVALIDO', 'El período tiene que ser AAAA-MM.');
  if (periodo >= periodoDe(ahora)) throw new ErrorApp(422, 'PERIODO_EN_CURSO', 'El período todavía no terminó.');
  const estado = await estadoDelTitular(pool, usuarioId, desde, ahora);
  if (!estado.partida) throw new ErrorApp(422, 'SIN_PUNTO_DE_PARTIDA', 'Primero hay que hacer el punto de partida.');
  const resumen = estado.resumen(periodo);
  const abiertas = estado.incidencias.filter((i) => i.estado === 'abierta' && i.fecha && periodoDe(i.fecha) <= periodo).length;
  if (!await insertarCierre(pool, usuarioId, autorId, resumen, abiertas)) throw new ErrorApp(409, 'PERIODO_CERRADO', 'Ese período ya está cerrado.');
  return { resumen, incidenciasAbiertas: abiertas };
}
