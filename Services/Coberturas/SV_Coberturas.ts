import type pg from 'pg';
import { clasificarCuenta } from '../../Domain/Cuentas/clasificar-cuenta';
import { buscarPropsSinBroker, emparejarBrokerYProps, type TradeClasificado } from '../../Domain/Cobertura/emparejar-broker-y-props';
import type { FilaTelemetria } from '../../Domain/Trades/estado-en-vivo';
import { eventosDeUsuario } from '../../Models/Ninja/MD_TB_NinjaEventos';
import { armarTrades } from '../Trades/SV_Trades';

/** Rol de una cuenta según su nombre. shortcut: un nombre solo numérico se toma como broker hasta que exista la confirmación del trader (T9). */
function rolDeCuenta(accountName: string, connectionName: string): TradeClasificado['rol'] | null {
  const tipo = clasificarCuenta(
    { accountName, connectionName, connectionStatus: '', providerName: '', cashValue: null, netLiquidation: null, totalCashBalance: null, realizedProfitLoss: null, unrealizedProfitLoss: null },
    new Date(0).toISOString()
  ).type;
  return tipo === 'prop' ? 'prop' : tipo === 'numeric' ? 'broker' : null;
}

/** Trades del titular (de todas sus PCs) emparejados en coberturas: broker + props. */
export function armarCoberturas(filas: readonly (FilaTelemetria & { conector_id?: string })[], ahora = new Date()) {
  const pcsDeCuenta = new Map<string, Set<string>>();
  for (const fila of filas) if (fila.conector_id) (pcsDeCuenta.get(fila.account_name) ?? pcsDeCuenta.set(fila.account_name, new Set()).get(fila.account_name)!).add(fila.conector_id);

  const clasificados: TradeClasificado[] = armarTrades(filas, ahora).flatMap((trade) => {
    const rol = rolDeCuenta(trade.accountName, trade.connectionName);
    return rol ? [{ ...trade, rol, cuentaId: trade.accountName, pcs: [...(pcsDeCuenta.get(trade.accountName) ?? [])] }] : [];
  });
  const coberturas = emparejarBrokerYProps(clasificados);
  const emparejadas = new Set(coberturas.flatMap((c) => c.props.map((p) => `${p.accountName}@${p.abiertoAt}`)));
  return {
    coberturas,
    propsSinBroker: buscarPropsSinBroker(clasificados.filter((t) => t.rol === 'prop' && !emparejadas.has(`${t.accountName}@${t.abiertoAt}`))),
    abiertos: clasificados.filter((t) => t.estado !== 'closed'),
    trades: clasificados
  };
}

export async function coberturasDeUsuario(pool: pg.Pool, usuarioId: string, desde: string, ahora = new Date()) {
  return armarCoberturas(await eventosDeUsuario(pool, usuarioId, desde), ahora);
}
