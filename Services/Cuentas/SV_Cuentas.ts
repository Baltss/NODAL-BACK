import type pg from 'pg';
import { armarCuentasProp, type ProgramaDeCuenta } from '../../Domain/Cuentas/armar-cuentas-prop';
import { clasificarCuenta } from '../../Domain/Cuentas/clasificar-cuenta';
import type { Trade } from '../../Domain/Trades/armar-trades';
import { vistasDeCuentas } from '../../Models/Ninja/MD_TB_NinjaInventarios';

type Vista = { cuenta: string; conexion: string; at: string; saldo: number | null };

/** Programa de la cuenta según su nombre; null si no es una cuenta prop reconocida. */
function programaDe(cuenta: string, conexion: string): ProgramaDeCuenta | null {
  const c = clasificarCuenta(
    { accountName: cuenta, connectionName: conexion, connectionStatus: '', providerName: '', cashValue: null, netLiquidation: null, totalCashBalance: null, realizedProfitLoss: null, unrealizedProfitLoss: null },
    new Date(0).toISOString()
  );
  return c.type === 'prop' && c.codigoEmpresa && c.fase
    ? { codigoEmpresa: c.codigoEmpresa, producto: c.producto, fase: c.fase, tamanoCentavos: c.tamanoEnCentavos }
    : null;
}

/** Cuentas prop del titular con su estado (viva, quemada, pasó a funded), desde trades e inventarios. */
export function armarCuentasDelTitular(trades: readonly Trade[], vistas: readonly Vista[]) {
  const cuentas = new Map<string, ProgramaDeCuenta>();
  for (const { cuenta, conexion } of [...vistas, ...trades.map((t) => ({ cuenta: t.accountName, conexion: t.connectionName }))]) {
    const programa = cuentas.has(cuenta) ? null : programaDe(cuenta, conexion);
    if (programa) cuentas.set(cuenta, programa);
  }
  return armarCuentasProp(cuentas, trades, vistas.filter((v) => cuentas.has(v.cuenta)));
}

export async function cuentasDeUsuario(pool: pg.Pool, usuarioId: string, desde: string, trades: readonly Trade[]) {
  return armarCuentasDelTitular(trades, await vistasDeCuentas(pool, usuarioId, desde));
}
