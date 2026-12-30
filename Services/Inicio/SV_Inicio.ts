import type pg from 'pg';
import { estadoDeConectores } from '../../Domain/Conectores/estado-de-conectores';
import { periodoDe } from '../../Domain/Periodos/periodo';
import { instalacionesDeUsuario } from '../../Models/Conector/MD_TB_Conectores';
import { gananciaPorAdministrar } from '../Administracion/SV_Paneles';
import { saldosDelBroker } from '../Broker/SV_Broker';
import { VERSION_CONECTOR } from '../Conector/SV_Actualizacion';
import { titularDeHoy } from '../Titular/SV_Titular';
import { pendientesDelTitular } from './SV_Pendientes';

/** Lo que muestra la página de inicio: cuánto hay, cómo va el mes, qué falta resolver y qué PCs están mandando datos. */
export async function inicioDelTitular(pool: pg.Pool, usuarioId: string, ahora = new Date()) {
  const [titular, instalaciones, porAdministrar] = await Promise.all([titularDeHoy(pool, usuarioId, ahora), instalacionesDeUsuario(pool, usuarioId), gananciaPorAdministrar(pool, usuarioId, periodoDe(ahora), ahora)]);
  const { estado } = titular;
  const mes = estado.resumen(periodoDe(ahora));
  const vivas = estado.cuentas.filter((c) => c.estado === 'viva');
  const broker = saldosDelBroker(titular);

  return {
    partidaAt: estado.partida?.at ?? null, periodo: mes.periodo,
    brokerCentavos: broker.saldoCentavos, billeterasCentavos: estado.billeteras.saldos.reduce((t, b) => t + b.saldoCentavos, 0),
    gananciaCentavos: mes.gananciaRealizadaCentavos, comisionCentavos: mes.comisionCentavos, /** null: no administra una sala. */ porAdministrarCentavos: porAdministrar, abiertoCentavos: mes.flotanteCentavos,
    cuentasVivas: vivas.length, cuentasFunded: vivas.filter((c) => c.programa.fase !== 'Evaluation').length,
    pendientes: pendientesDelTitular(titular),
    conectores: estadoDeConectores(instalaciones, VERSION_CONECTOR, ahora),
  };
}
