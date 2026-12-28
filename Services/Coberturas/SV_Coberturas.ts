import type pg from 'pg';
import { clasificarCuenta } from '../../Domain/Cuentas/clasificar-cuenta';
import { conciliar } from '../../Domain/Cobertura/conciliar-a-mano';
import type { TradeClasificado } from '../../Domain/Cobertura/emparejar-broker-y-props';
import { tiposConfirmados, type Decision } from '../../Domain/Decisiones/aplicar-decisiones';
import type { FilaTelemetria } from '../../Domain/Trades/estado-en-vivo';
import { decisionesVigentes } from '../../Models/Decisiones/MD_TB_Decisiones';
import { eventosDeUsuario } from '../../Models/Ninja/MD_TB_NinjaEventos';
import { armarTrades } from '../Trades/SV_Trades';

/** Rol de una cuenta: el que confirmó el trader o, si no, el que dice su nombre (un nombre solo numérico se toma como broker hasta que lo confirme). */
export function rolDeCuenta(accountName: string, connectionName: string, confirmados: ReadonlyMap<string, 'broker' | 'prop'> = new Map()): TradeClasificado['rol'] | null {
  const confirmado = confirmados.get(accountName);
  if (confirmado) return confirmado;
  const tipo = clasificarCuenta(
    { accountName, connectionName, connectionStatus: '', providerName: '', cashValue: null, netLiquidation: null, totalCashBalance: null, realizedProfitLoss: null, unrealizedProfitLoss: null },
    new Date(0).toISOString()
  ).type;
  return tipo === 'prop' ? 'prop' : tipo === 'numeric' ? 'broker' : null;
}

/** Trades del titular, de todas sus PCs, con el rol de cada cuenta (broker o prop). */
export function clasificarTrades(filas: readonly (FilaTelemetria & { conector_id?: string })[], ahora = new Date(), decisiones: readonly Decision[] = []): TradeClasificado[] {
  const confirmados = tiposConfirmados(decisiones);
  const pcsDeCuenta = new Map<string, Set<string>>();
  for (const fila of filas) if (fila.conector_id) (pcsDeCuenta.get(fila.account_name) ?? pcsDeCuenta.set(fila.account_name, new Set()).get(fila.account_name)!).add(fila.conector_id);
  return armarTrades(filas, ahora).flatMap((trade) => {
    const rol = rolDeCuenta(trade.accountName, trade.connectionName, confirmados);
    return rol ? [{ ...trade, rol, cuentaId: trade.accountName, pcs: [...(pcsDeCuenta.get(trade.accountName) ?? [])] }] : [];
  });
}

/** Trades emparejados en coberturas (broker + props), con las decisiones del trader aplicadas. */
export const armarCoberturas = (filas: readonly (FilaTelemetria & { conector_id?: string })[], ahora = new Date(), decisiones: readonly Decision[] = []) =>
  conciliar(clasificarTrades(filas, ahora, decisiones), decisiones);

export async function coberturasDeUsuario(pool: pg.Pool, usuarioId: string, desde: string, ahora = new Date()) {
  const [filas, decisiones] = await Promise.all([eventosDeUsuario(pool, usuarioId, desde), decisionesVigentes(pool, usuarioId)]);
  return armarCoberturas(filas, ahora, decisiones);
}
