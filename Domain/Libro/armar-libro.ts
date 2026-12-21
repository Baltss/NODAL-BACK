import type { Cobertura, TradeClasificado } from '../Cobertura/emparejar-broker-y-props';
import type { MovimientoDeDinero } from '../Dinero/detectar-movimientos-de-dinero';
import { claves } from '../Incidencias/claves';

export type LineaDelLibro = Readonly<{ cuenta: string; centavos: number }>;

export type MovimientoDelLibro = Readonly<{
  tipo: 'trade' | 'sin_cobertura' | 'conflicto' | 'props_sin_broker' | 'deposito' | 'retiro' | 'trade_no_informado';
  /** Clave de lo que originó el movimiento: las decisiones del trader lo encuentran por acá. */
  clave: string;
  /** Hora del broker en que el movimiento afecta el saldo. */
  fecha: string;
  cuentaBroker: string | null;
  /** Cuánto movió el saldo del broker. */
  resultadoCentavos: number;
  /** Reparto por cuenta prop: suma exactamente el resultado (el redondeo va a la primera cuenta). */
  lineas: readonly LineaDelLibro[];
  /** Saldo del broker (todas las cuentas broker sumadas) después del movimiento. Se calcula, no se guarda. */
  saldoDespuesCentavos: number;
}>;

const centavos = (valor: number) => Math.round(valor * 100);

function lineasDe(cobertura: Cobertura): LineaDelLibro[] {
  const lineas = [...cobertura.props]
    .sort((a, b) => a.accountName.localeCompare(b.accountName))
    .map((p) => ({ cuenta: p.accountName, centavos: p.resultadoBrokerRepartidoEnCentavos }));
  // El resto del redondeo queda en la cuenta líder (la primera), para que el reparto sume exacto.
  if (lineas.length) lineas[0] = { ...lineas[0], centavos: lineas[0].centavos - cobertura.diferenciaRedondeoEnCentavos };
  return lineas;
}

const TIPO_DE_COBERTURA = { ready: 'trade', unmatched: 'sin_cobertura', conflict: 'conflicto' } as const;

/**
 * El libro del titular: trades, props sin broker y movimientos de dinero en orden de
 * hora del broker, con el saldo corriente. Un trade que llega tarde cae en su lugar
 * porque el orden y los saldos se recalculan siempre.
 */
export function armarLibro(
  coberturas: readonly Cobertura[],
  propsSinBroker: readonly (readonly TradeClasificado[])[],
  dinero: readonly MovimientoDeDinero[],
): MovimientoDelLibro[] {
  const sinSaldo: Omit<MovimientoDelLibro, 'saldoDespuesCentavos'>[] = [
    ...coberturas.map((c) => ({
      tipo: TIPO_DE_COBERTURA[c.estado],
      clave: claves.cobertura(c),
      fecha: [c.broker, ...c.copiador].map((t) => t.planoAt ?? t.ultimoEventoAt).sort().at(-1)!,
      cuentaBroker: c.broker.accountName,
      resultadoCentavos: c.resultadoBrokerEnCentavos,
      lineas: c.estado === 'ready' ? lineasDe(c) : [],
    })),
    ...propsSinBroker.map((grupo) => ({
      tipo: 'props_sin_broker' as const,
      clave: claves.props(grupo),
      fecha: grupo.map((t) => t.planoAt ?? t.ultimoEventoAt).sort().at(-1)!,
      cuentaBroker: null,
      resultadoCentavos: 0,
      lineas: [...new Set(grupo.map((t) => t.accountName))].sort().map((cuenta) => ({ cuenta, centavos: 0 })),
    })),
    ...dinero.flatMap((m) => [
      ...(m.tradeNoInformadoCentavos ? [{ tipo: 'trade_no_informado' as const, clave: `${claves.dinero(m)}:trade`, fecha: m.hasta, cuentaBroker: m.cuenta, resultadoCentavos: m.tradeNoInformadoCentavos, lineas: [] }] : []),
      ...(m.efectivoCentavos ? [{ tipo: m.efectivoCentavos > 0 ? 'deposito' as const : 'retiro' as const, clave: claves.dinero(m), fecha: m.hasta, cuentaBroker: m.cuenta, resultadoCentavos: m.efectivoCentavos, lineas: [] }] : []),
    ]),
  ].sort((a, b) => a.fecha.localeCompare(b.fecha));

  // Saldo de apertura: el saldo de cada cuenta broker antes de su primer trade.
  const primero = new Map<string, number>();
  for (const c of [...coberturas].sort((a, b) => a.broker.abiertoAt.localeCompare(b.broker.abiertoAt)))
    if (!primero.has(c.broker.accountName) && c.broker.saldoInicial !== null) primero.set(c.broker.accountName, centavos(c.broker.saldoInicial));
  let saldo = [...primero.values()].reduce((total, valor) => total + valor, 0);

  return sinSaldo.map((m) => ({ ...m, saldoDespuesCentavos: (saldo += m.resultadoCentavos) }));
}
