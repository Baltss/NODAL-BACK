import type { Decision } from '../Decisiones/aplicar-decisiones';
import { claves, idDeTrade } from '../Incidencias/claves';
import { redondearComoPlanilla, repartirExacto } from '../Libro/repartir-resultado';
import { buscarPropsSinBroker, emparejarBrokerYProps, type Cobertura, type TradeClasificado } from './emparejar-broker-y-props';

const centavos = (valor: number) => redondearComoPlanilla(valor * 100);
export const cierreDe = (t: TradeClasificado) => t.planoAt ?? t.ultimoEventoAt;

/**
 * Encuentra un trade por su id. Si después llegó una ejecución anterior, la hora de apertura
 * cambió: vale el trade de esa cuenta que estaba en curso a la hora guardada.
 */
export function buscadorDeTrades(trades: readonly TradeClasificado[]) {
  const exactos = new Map(trades.map((t) => [idDeTrade(t), t]));
  return (id: string) => {
    const corte = id.lastIndexOf('@');
    const [cuenta, hora] = [id.slice(0, corte), id.slice(corte + 1)];
    return exactos.get(id) ?? trades.find((t) => t.accountName === cuenta && t.abiertoAt <= hora && hora <= cierreDe(t)) ?? null;
  };
}

/** Un trade trabado abierto que el trader cerró a mano. Si Ninja informa el cierre real, vale el de Ninja. */
function cerrarAMano(trades: readonly TradeClasificado[], decisiones: readonly Decision[]): TradeClasificado[] {
  const cierres = new Map(decisiones.filter((d) => d.solucion === 'cerrar_trade').map((d) => [d.clave, d.datos.resultadoCentavos!]));
  return trades.map((t) => {
    const resultado = t.estado === 'closed' ? undefined : cierres.get(claves.abierto(t));
    if (resultado === undefined) return t;
    return { ...t, estado: 'closed', planoAt: cierreDe(t), asentadoAt: t.ultimoEventoAt, resultado: resultado / 100,
      saldoFinal: t.saldoInicial === null ? null : (centavos(t.saldoInicial) + resultado) / 100 };
  });
}

/** Resultado que informó Ninja para un grupo de trades del broker; null si falta el de alguno. */
export const resultadoDeNinja = (brokers: readonly TradeClasificado[]) =>
  brokers.some((t) => t.resultado === null) ? null : centavos(brokers.reduce((total, t) => total + t.resultado!, 0));

/**
 * Arma las coberturas del titular. Primero lo que decidió el trader (eliminar y conciliar),
 * que saca esos trades del pozo; el sistema empareja solo lo que queda. Por eso un trade
 * nunca está en dos conciliaciones, y un recálculo nunca pisa una decisión.
 */
export function conciliar(originales: readonly TradeClasificado[], decisiones: readonly Decision[] = []) {
  const trades = cerrarAMano(originales, decisiones);
  const buscar = buscadorDeTrades(trades);
  const eliminados = new Map<TradeClasificado, Decision>();
  for (const d of decisiones) if (d.solucion === 'eliminar')
    for (const id of d.datos.trades ?? []) { const t = buscar(id); if (t) eliminados.set(t, d); }

  const usados = new Set<TradeClasificado>();
  const manuales: Cobertura[] = [];
  /** Decisiones cuyo trade del broker ya no existe: no se aplican, y hay que mostrarlas. */
  const perdidas: Decision[] = [];
  for (const d of decisiones.filter((x) => x.solucion === 'conciliar')) {
    const libres = (ids: readonly string[] = []) => [...new Set(ids.map(buscar))]
      .filter((t): t is TradeClasificado => t !== null && !eliminados.has(t) && !usados.has(t));
    const principal = buscar(d.datos.brokers?.[0] ?? '');
    if (!principal) { perdidas.push(d); continue; }
    const [broker, ...copiador] = libres(d.datos.brokers);
    if (broker !== principal) continue;                                   // el trade está eliminado
    const props = libres(d.datos.props);
    // Una prop elegida cuyo trade ya no está sigue asignada, como cuenta sin trade.
    const sinTrade = [...(d.datos.cuentas ?? []), ...(d.datos.props ?? []).filter((id) => !buscar(id)).map((id) => id.slice(0, id.lastIndexOf('@')))];
    const cuentasSinTrade = [...new Set(sinTrade)].filter((c) => !props.some((p) => p.accountName === c));
    const cuentas = [...new Set([...props.map((p) => p.accountName), ...cuentasSinTrade])];
    const resultado = d.datos.resultadoCentavos ?? resultadoDeNinja([broker, ...copiador]) ?? 0;
    const aMano = d.datos.reparto ?? [];
    // El reparto a mano vale mientras siga siendo de estas cuentas y sume el resultado.
    const vale = aMano.length === cuentas.length && aMano.every((l) => cuentas.includes(l.cuenta))
      && aMano.reduce((total, l) => total + l.centavos, 0) === resultado;
    [broker, ...copiador, ...props].forEach((t) => usados.add(t));
    manuales.push({ broker, copiador, resultadoBrokerEnCentavos: resultado, props, cuentasSinTrade,
      reparto: vale ? aMano : repartirExacto(resultado, cuentas), estado: cuentas.length ? 'ready' : 'unmatched',
      manual: { clave: d.clave, motivo: d.motivo } });
  }

  const libres = trades.filter((t) => !usados.has(t) && !eliminados.has(t));
  const { coberturas: automaticas, enCurso } = emparejarBrokerYProps(libres);
  const emparejadas = new Set([...automaticas, ...enCurso].flatMap((c) => c.props));
  return {
    trades,
    coberturas: [...manuales, ...automaticas].sort((a, b) => a.broker.abiertoAt.localeCompare(b.broker.abiertoAt)),
    propsSinBroker: buscarPropsSinBroker(libres.filter((t) => t.rol === 'prop' && !emparejadas.has(t))),
    enCurso,
    abiertos: libres.filter((t) => t.estado !== 'closed'),
    eliminados,
    perdidas,
  };
}
export type Conciliacion = ReturnType<typeof conciliar>;
