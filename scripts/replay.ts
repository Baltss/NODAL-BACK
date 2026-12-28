// Uso: npm run replay -- --email a@x.com --desde 2026-12-01 [--hasta 2026-12-02] [--resumen]
// Imprime los trades que el motor arma con los datos crudos de la base.
import { createHash } from 'node:crypto';
import { parseArgs } from 'node:util';
import { db } from '../DataBase/db';
import { eventosDeUsuario } from '../Models/Ninja/MD_TB_NinjaEventos';
import { armarTrades } from '../Services/Trades/SV_Trades';
import { armarCoberturas } from '../Services/Coberturas/SV_Coberturas';
import { estadoDelTitular } from '../Services/Titular/SV_Titular';

const { values } = parseArgs({
  options: { email: { type: 'string' }, desde: { type: 'string' }, hasta: { type: 'string' }, cuenta: { type: 'string' }, resumen: { type: 'boolean' }, coberturas: { type: 'boolean' }, libro: { type: 'boolean' }, cuentas: { type: 'boolean' }, incidencias: { type: 'boolean' }, periodo: { type: 'string' } }
});
if (!values.email || !values.desde) throw new Error('Uso: --email a@x.com --desde AAAA-MM-DD [--hasta AAAA-MM-DD] [--resumen]');

const hora = (iso: string | null) =>
  iso ? new Date(iso).toLocaleString('es-AR', { timeZone: 'America/Argentina/Buenos_Aires', hour12: false }) : '-';
try {
  const { rows } = await db().query<{ id: string }>('select id from usuarios where lower(email) = lower($1)', [values.email]);
  if (!rows[0]) throw new Error(`No existe el usuario ${values.email}`);
  const eventos = await eventosDeUsuario(db(), rows[0].id, values.desde);
  const trades = armarTrades(eventos).filter((t) => (!values.hasta || t.abiertoAt < values.hasta) && (!values.cuenta || t.accountName === values.cuenta));

  // Huella de los valores de todos los trades (no de los nombres de campo): un refactor no debe cambiarla.
  const huella = createHash('sha256').update(JSON.stringify(trades.map((t) => Object.values(t)))).digest('hex').slice(0, 16);
  console.log(`${values.email}: ${eventos.length} eventos, ${trades.length} trades, huella ${huella}`);
  if (values.periodo) {
    const r = (await estadoDelTitular(db(), rows[0].id, values.desde)).resumen(values.periodo);
    const pesos = (c: number) => (c / 100).toFixed(2);
    const cuadra = r.saldoInicialBrokerCentavos + r.resultadoTradesCentavos + r.depositosCentavos + r.retirosCentavos === r.saldoFinalBrokerCentavos;
    console.log(`PERIODO ${r.periodo} | broker inicial ${pesos(r.saldoInicialBrokerCentavos)} + trades ${pesos(r.resultadoTradesCentavos)} + depósitos ${pesos(r.depositosCentavos)} ` +
      `+ retiros ${pesos(r.retirosCentavos)} = final ${pesos(r.saldoFinalBrokerCentavos)} (${cuadra ? 'CUADRA' : 'NO CUADRA'}) | payouts confirmados ${r.payoutsConfirmados} ` +
      `(${pesos(r.payoutsConfirmadosCentavos)}), pendientes ${r.payoutsPendientes} | compradas ${r.cuentasCompradas} (${r.cuentasSinPrecio} sin precio), quemadas ${r.cuentasQuemadas}, pases a funded ${r.pasesAFunded} ` +
      `| ganancia realizada ${pesos(r.gananciaRealizadaCentavos)}, arrastre recuperado ${pesos(r.arrastreRecuperadoCentavos)} perdido ${pesos(r.arrastrePerdidoCentavos)} pendiente ${pesos(r.arrastrePendienteCentavos)}, ` +
      `flotante ${pesos(r.flotanteCentavos)}, comisión ${pesos(r.comisionCentavos)} (${r.comisionEtiqueta}), trader ${pesos(r.gananciaTraderCentavos)}`);
  } else if (values.incidencias) {
    const { incidencias, payouts } = await estadoDelTitular(db(), rows[0].id, values.desde);
    for (const i of incidencias.filter((i) => i.estado === 'abierta' && !['sin_cobertura', 'props_sin_broker', 'cuenta_numerica'].includes(i.codigo)))
      console.log(['INCIDENCIA', i.codigo, i.fecha ? hora(i.fecha) : '-', i.cuenta ?? '-', i.mensaje].join(' | '));
    const porCodigo = new Map<string, string>();
    for (const i of incidencias) porCodigo.set(i.codigo, `${incidencias.filter((x) => x.codigo === i.codigo && x.estado === 'abierta').length} abiertas / ${incidencias.filter((x) => x.codigo === i.codigo).length}`);
    console.log(`incidencias: ${[...porCodigo].map(([c, n]) => `${c} ${n}`).join('; ')}; payouts detectados ${payouts.filter((p) => p.cumpleRegla).length}`);
  } else if (values.cuentas) {
    const vidas = (await estadoDelTitular(db(), rows[0].id, values.desde)).cuentas;
    for (const v of vidas.filter((v) => v.estado !== 'viva' || v.vieneDe || v.faltaConfirmar))
      console.log(['CUENTA', v.cuenta, v.programa.fase, v.estado, `compra ${hora(v.primeraVezAt)}`, v.quemadaAt ? `quemada ${hora(v.quemadaAt)}` : '',
        v.pasoA ? `pasó a ${v.pasoA}` : '', v.vieneDe ? `viene de ${v.vieneDe}` : '', `piso ${v.pisoCentavos === null ? '-' : v.pisoCentavos / 100} saldo ${v.saldoActualCentavos / 100}`, v.faltaConfirmar ? `FALTA CONFIRMAR ${v.faltaConfirmar}` : ''].join(' | '));
    const cuenta = (e: string) => vidas.filter((v) => v.estado === e).length;
    console.log(`cuentas: ${vidas.length} (${cuenta('viva')} vivas, ${cuenta('quemada')} quemadas, ${cuenta('paso_a_funded')} pasaron a funded, ${cuenta('desaparecida')} desaparecidas)`);
  } else if (values.libro) {
    const { libro, cuentasBroker } = await estadoDelTitular(db(), rows[0].id, values.desde);
    const pesos = (c: number) => (c / 100).toFixed(2);
    for (const m of libro.filter((m) => m.tipo !== 'trade' && m.tipo !== 'props_sin_broker'))
      console.log(['LIBRO', hora(m.fecha), m.tipo, m.cuentaBroker ?? '-', pesos(m.resultadoCentavos), `saldo ${pesos(m.saldoDespuesCentavos)}`].join(' | '));
    // Control: el saldo final del libro tiene que ser el saldo real del broker (última lectura plana de cada cuenta).
    const real = cuentasBroker.reduce((total, cuenta) => {
      const ultima = eventos.filter((e) => e.account_name === cuenta && e.event_type === 'balance' && e.payload.unrealizedProfitLoss === 0
        && typeof e.payload.netLiquidation === 'number' && e.payload.netLiquidation > 0).at(-1);
      return total + Math.round(Number(ultima?.payload.cashValue ?? 0) * 100);
    }, 0);
    const final = libro.at(-1)?.saldoDespuesCentavos ?? 0;
    const cuenta = (tipo: string) => libro.filter((m) => m.tipo === tipo).length;
    console.log(`libro: ${libro.length} movimientos (${cuenta('trade')} trades, ${cuenta('sin_cobertura')} sin cobertura, ${cuenta('props_sin_broker')} props sin broker, ` +
      `${cuenta('deposito')} depósitos, ${cuenta('retiro')} retiros, ${cuenta('trade_no_informado')} no informados); saldo libro ${pesos(final)} vs real ${pesos(real)}: ${final === real ? 'CUADRA' : 'NO CUADRA'}`);
  } else if (values.coberturas) {
    const { coberturas, propsSinBroker, abiertos } = armarCoberturas(eventos);
    const cortas = (cuentas: readonly { accountName: string }[]) => cuentas.map((c) => c.accountName.slice(-3)).join(',');
    for (const c of coberturas.filter((c) => !values.hasta || c.broker.abiertoAt < values.hasta))
      console.log(['COB', hora(c.broker.abiertoAt), c.broker.accountName, c.estado, (c.resultadoBrokerEnCentavos / 100).toFixed(2),
        c.copiador.length ? `copiador ${c.copiador.length}` : '-', `${c.props.length} props`, cortas(c.props),
        c.estado === 'conflict' ? `${c.broker.direccion} ${c.broker.quantity} ${c.broker.instrumentos.join('+')} plano ${hora(c.broker.planoAt)}` : ''].join(' | '));
    for (const g of propsSinBroker) console.log(['SIN_BROKER', hora(g[0].abiertoAt), g[0].direccion, `${g.length} props`, cortas(g)].join(' | '));
    // Diagnóstico: props cerradas que no quedaron en ninguna cobertura ni en un grupo sin broker.
    const usadas = new Set([...coberturas.flatMap((c) => c.props), ...propsSinBroker.flat()].map((p) => `${p.accountName}@${p.abiertoAt}`));
    for (const t of armarTrades(eventos).filter((t) => /^LF|^MFF|^TDFY|^FTMO/.test(t.accountName) && t.estado === 'closed' && !usadas.has(`${t.accountName}@${t.abiertoAt}`)))
      console.log(['PROP_SUELTA', hora(t.abiertoAt), t.accountName, t.direccion, t.quantity, t.instrumentos.join('+'), `plano ${hora(t.planoAt)}`].join(' | '));
    for (const t of abiertos) console.log(['ABIERTO', hora(t.abiertoAt), t.accountName, t.estado].join(' | '));
    const cuenta = (e: string) => coberturas.filter((c) => c.estado === e).length;
    console.log(`coberturas: ${cuenta('ready')} listas, ${cuenta('unmatched')} sin cobertura, ${cuenta('conflict')} en conflicto; ${propsSinBroker.length} grupos de props sin broker; ${abiertos.length} abiertos`);
  } else if (values.resumen) {
    const porCuenta = new Map<string, Record<string, number>>();
    for (const t of trades) {
      const c = porCuenta.get(t.accountName) ?? {};
      c[t.estado] = (c[t.estado] ?? 0) + 1;
      porCuenta.set(t.accountName, c);
    }
    for (const [cuenta, estados] of porCuenta) console.log(`${cuenta} ${JSON.stringify(estados)}`);
  } else {
    for (const t of trades)
      console.log(
        [t.abiertoAt, hora(t.abiertoAt), t.accountName, t.direccion ?? '-', t.quantity, t.estado, t.resultado ?? '-', `${t.saldoInicial ?? '-'} → ${t.saldoFinal ?? '-'}`, `min ${t.minimoNetLiq ?? '-'}`].join(' | ')
      );
  }
} finally {
  await db().end();
}
