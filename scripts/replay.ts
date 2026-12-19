// Uso: npm run replay -- --email a@x.com --desde 2026-12-01
// Imprime los trades que el motor arma con los datos crudos de la base.
import { parseArgs } from 'node:util';
import { db } from '../DataBase/db';
import { tradesDeUsuario } from '../Services/Trades/SV_Trades';

const { values } = parseArgs({ options: { email: { type: 'string' }, desde: { type: 'string' } } });
if (!values.email || !values.desde) throw new Error('Uso: --email a@x.com --desde AAAA-MM-DD');

const hora = (iso: string | null) =>
  iso ? new Date(iso).toLocaleString('es-AR', { timeZone: 'America/Argentina/Buenos_Aires', hour12: false }) : '-';
try {
  const { rows } = await db().query<{ id: string }>('select id from usuarios where lower(email) = lower($1)', [values.email]);
  if (!rows[0]) throw new Error(`No existe el usuario ${values.email}`);
  const trades = await tradesDeUsuario(db(), rows[0].id, values.desde);
  console.log(`${trades.length} trades de ${values.email} desde ${values.desde}`);
  for (const t of trades)
    console.log(
      [hora(t.openedAt), t.accountName, t.direction ?? '-', t.quantity, t.status, t.result ?? '-', `${t.openingBalance ?? '-'} → ${t.closingBalance ?? '-'}`, `min ${t.minimumNetLiquidation ?? '-'}`].join(' | ')
    );
} finally {
  await db().end();
}
