// Uso: npm run replay -- --email a@x.com --desde 2026-12-01 [--hasta 2026-12-02] [--resumen]
// Imprime los trades que el motor arma con los datos crudos de la base.
import { createHash } from 'node:crypto';
import { parseArgs } from 'node:util';
import { db } from '../DataBase/db';
import { eventosDeUsuario } from '../Models/Ninja/MD_TB_NinjaEventos';
import { armarTrades } from '../Services/Trades/SV_Trades';
import { armarCoberturas } from '../Services/Coberturas/SV_Coberturas';

const { values } = parseArgs({
  options: { email: { type: 'string' }, desde: { type: 'string' }, hasta: { type: 'string' }, cuenta: { type: 'string' }, resumen: { type: 'boolean' }, coberturas: { type: 'boolean' } }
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
  if (values.coberturas) {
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
