import { armarCuentasProp, type ObservacionDeInventario, type ProgramaDeCuenta } from '../../Domain/Cuentas/armar-cuentas-prop';
import { clasificarCuenta } from '../../Domain/Cuentas/clasificar-cuenta';
import { confirmadoDeCadaCuenta, puntoDePartida, type Decision } from '../../Domain/Decisiones/aplicar-decisiones';
import { PC_A_MANO, type Identidad } from '../../Models/Identidades/MD_TB_Identidades';
import type { VistaDeCuenta } from '../../Models/Ninja/MD_TB_NinjaInventarios';
import type { Trade } from '../../Domain/Trades/armar-trades';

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

/** Cuentas prop del titular con su estado (viva, quemada, pasó a funded), desde trades, inventarios y lo que confirmó. */
export function armarCuentasDelTitular(trades: readonly Trade[], vistas: readonly ObservacionDeInventario[], decisiones: readonly Decision[], ahora: Date) {
  const cuentas = new Map<string, ProgramaDeCuenta>();
  for (const { cuenta, conexion } of [...vistas, ...trades.map((t) => ({ cuenta: t.accountName, conexion: t.connectionName }))]) {
    const programa = cuentas.has(cuenta) ? null : programaDe(cuenta, conexion);
    if (programa) cuentas.set(cuenta, programa);
  }
  return armarCuentasProp(cuentas, trades, vistas.filter((v) => cuentas.has(v.cuenta)), confirmadoDeCadaCuenta(decisiones), ahora);
}

/** Suma las cuentas que el trader agregó a mano en su punto de partida, hasta que Ninja las muestre. */
export function conCuentasAMano(vistas: readonly VistaDeCuenta[], decisiones: readonly Decision[]): readonly VistaDeCuenta[] {
  const seVen = new Set(vistas.map((v) => v.cuenta));
  const aMano = (puntoDePartida(decisiones)?.cuentas ?? []).flatMap(({ cuenta, at, aMano: m }) => m && !seVen.has(cuenta)
    ? [{ cuenta, conexion: '', conector_id: PC_A_MANO + (m.identidad ?? ''), de: m.identidad ?? '', veces: 1, at, saldo: m.saldoCentavos / 100 }] : []);
  return aMano.length ? [...vistas, ...aMano].sort((a, b) => a.at.localeCompare(b.at)) : vistas;
}

/** La identidad de una cuenta es la de la PC que más veces la mostró. */
export function identidadDeCadaCuenta(vistas: readonly VistaDeCuenta[], trades: readonly { accountName: string; pcs?: readonly string[] }[], identidades: ReadonlyMap<string, Identidad>) {
  const veces = new Map<string, Map<string, number>>();
  const contar = (numero: string, pc: string, cuantas = 1) => {
    const porPC = veces.get(numero) ?? veces.set(numero, new Map()).get(numero)!;
    const id = identidades.get(pc)?.id ?? '';
    porPC.set(id, (porPC.get(id) ?? 0) + cuantas);
  };
  vistas.forEach((v) => contar(v.cuenta, v.conector_id, v.veces));
  trades.forEach((t) => { if (!veces.has(t.accountName)) t.pcs?.forEach((pc) => contar(t.accountName, pc)); });
  const porId = new Map([...identidades.values()].map((i) => [i.id, i]));
  return (numero: string) => porId.get([...(veces.get(numero) ?? [])].sort((a, b) => b[1] - a[1])[0]?.[0] ?? '') ?? null;
}
