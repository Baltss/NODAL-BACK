// Comisión acordada con un usuario, hasta que exista el panel de Admin Master.
// Uso: npx tsx scripts/comision.ts --email a@x.com --porcentaje 40   (--porcentaje sin: vuelve a los tramos generales)
import { parseArgs } from 'node:util';
import { db, transaccion } from '../DataBase/db';

const { values: { email, porcentaje } } = parseArgs({ options: { email: { type: 'string' }, porcentaje: { type: 'string' } } });
const bps = porcentaje === 'sin' ? null : Math.round(Number(porcentaje) * 100);
if (!email || !porcentaje || (bps !== null && !(bps >= 0 && bps <= 10_000))) throw new Error('Uso: --email a@x.com --porcentaje 0 a 100 (o "sin")');
await transaccion(async (cliente) => {
  const { rows } = await cliente.query<{ id: string }>('update usuarios set comision_bps = $2 where lower(email) = lower($1) returning id', [email, bps]);
  if (!rows[0]) throw new Error(`No existe el usuario ${email}`);
  await cliente.query(`insert into auditoria (usuario_id, accion, objetivo, datos) values ($1, 'comision', $2, $3)`, [rows[0].id, email, JSON.stringify({ comisionBps: bps })]);
});
console.log(`${email}: comisión ${bps === null ? 'por tramos' : `${bps / 100}%`}`);
await db().end();
