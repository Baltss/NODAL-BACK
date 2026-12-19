// Uso: npm run replay -- --email a@x.com --desde 2026-12-01 [--hasta 2026-12-02] [--resumen]
// Imprime los trades que el motor arma con los datos crudos de la base.
import { createHash } from 'node:crypto';
import { parseArgs } from 'node:util';
import { db } from '../DataBase/db';
import { eventosDeUsuario } from '../Models/Ninja/MD_TB_NinjaEventos';
import { armarTrades } from '../Services/Trades/SV_Trades';

const { values } = parseArgs({
  options: { email: { type: 'string' }, desde: { type: 'string' }, hasta: { type: 'string' }, cuenta: { type: 'string' }, resumen: { type: 'boolean' } }
});
if (!values.email || !values.desde) throw new Error('Uso: --email a@x.com --desde AAAA-MM-DD [--hasta AAAA-MM-DD] [--resumen]');

const hora = (iso: string | null) =>
  iso ? new Date(iso).toLocaleString('es-AR', { timeZone: 'America/Argentina/Buenos_Aires', hour12: false }) : '-';
try {
  const { rows } = await db().query<{ id: string }>('select id from usuarios where lower(email) = lower($1)', [values.email]);
  if (!rows[0]) throw new Error(`No existe el usuario ${values.email}`);
  const eventos = await eventosDeUsuario(db(), rows[0].id, values.desde);
  const trades = armarTrades(eventos).filter((t) => (!values.hasta || t.openedAt < values.hasta) && (!values.cuenta || t.accountName === values.cuenta));

  // Huella de los valores de todos los trades (no de los nombres de campo): un refactor no debe cambiarla.
  const huella = createHash('sha256').update(JSON.stringify(trades.map((t) => Object.values(t)))).digest('hex').slice(0, 16);
  console.log(`${values.email}: ${eventos.length} eventos, ${trades.length} trades, huella ${huella}`);
  if (values.resumen) {
    const porCuenta = new Map<string, Record<string, number>>();
    for (const t of trades) {
      const c = porCuenta.get(t.accountName) ?? {};
      c[t.status] = (c[t.status] ?? 0) + 1;
      porCuenta.set(t.accountName, c);
    }
    for (const [cuenta, estados] of porCuenta) console.log(`${cuenta} ${JSON.stringify(estados)}`);
  } else {
    for (const t of trades)
      console.log(
        [t.openedAt, hora(t.openedAt), t.accountName, t.direction ?? '-', t.quantity, t.status, t.result ?? '-', `${t.openingBalance ?? '-'} → ${t.closingBalance ?? '-'}`, `min ${t.minimumNetLiquidation ?? '-'}`].join(' | ')
      );
  }
} finally {
  await db().end();
}
