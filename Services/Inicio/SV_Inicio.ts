import type pg from 'pg';
import { estadoDeConectores } from '../../Domain/Conectores/estado-de-conectores';
import type { Incidencia } from '../../Domain/Incidencias/armar-incidencias';
import { periodoDe } from '../../Domain/Periodos/periodo';
import { instalacionesDeUsuario } from '../../Models/Conector/MD_TB_Conectores';
import { saldosDelBroker } from '../Broker/SV_Broker';
import { VERSION_CONECTOR } from '../Conector/SV_Actualizacion';
import { titularDeHoy } from '../Titular/SV_Titular';

/** Lo que muestra la página de inicio: cuánto hay, cómo va el mes, qué falta resolver y qué PCs están mandando datos. */
export async function inicioDelTitular(pool: pg.Pool, usuarioId: string, ahora = new Date()) {
  const [titular, instalaciones] = await Promise.all([titularDeHoy(pool, usuarioId, ahora), instalacionesDeUsuario(pool, usuarioId)]);
  const { estado } = titular;
  const mes = estado.resumen(periodoDe(ahora));
  const vivas = estado.cuentas.filter((c) => c.estado === 'viva');
  const broker = saldosDelBroker(titular);

  /** Cuántas cosas de cada clase esperan al trader. Cada página muestra el detalle. */
  const pendientes = new Map<Incidencia['codigo'] | 'sin_billetera' | 'libro_distinto', number>();
  for (const i of estado.incidencias) if (i.estado === 'abierta') pendientes.set(i.codigo, (pendientes.get(i.codigo) ?? 0) + 1);
  const sinBilletera = estado.flujos.filter((f) => f.billetera === null && !f.porRegistrar).length;
  if (sinBilletera) pendientes.set('sin_billetera', sinBilletera);
  if (broker.diferenciaCentavos) pendientes.set('libro_distinto', 1);

  return {
    partidaAt: estado.partida?.at ?? null, periodo: mes.periodo,
    brokerCentavos: broker.saldoCentavos, billeterasCentavos: estado.billeteras.saldos.reduce((t, b) => t + b.saldoCentavos, 0),
    gananciaCentavos: mes.gananciaRealizadaCentavos, abiertoCentavos: mes.flotanteCentavos,
    cuentasVivas: vivas.length, cuentasFunded: vivas.filter((c) => c.programa.fase !== 'Evaluation').length,
    pendientes: [...pendientes].map(([codigo, cantidad]) => ({ codigo, cantidad })),
    conectores: estadoDeConectores(instalaciones, VERSION_CONECTOR, ahora),
  };
}
