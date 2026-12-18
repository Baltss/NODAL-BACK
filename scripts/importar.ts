// Uso: npm run importar -- --emails a@x.com,b@y.com --desde 2026-12-01
// Requiere OLD_DATABASE_URL (sistema actual, solo lectura) y DATABASE_URL (base nueva).
import pg from 'pg';
import { parseArgs } from 'node:util';
import { db } from '../DataBase/db';
import { importar } from './importar/importar';

const { values } = parseArgs({ options: { emails: { type: 'string' }, desde: { type: 'string' } } });
if (!values.emails || !values.desde) throw new Error('Uso: --emails a@x.com,b@y.com --desde AAAA-MM-DD');
if (!process.env.OLD_DATABASE_URL) throw new Error('Falta OLD_DATABASE_URL');

const viejo = new pg.Pool({ connectionString: process.env.OLD_DATABASE_URL, max: 2 });
try {
  console.log(await importar(viejo, db(), values.emails.split(','), values.desde));
} finally {
  await viejo.end();
  await db().end();
}
