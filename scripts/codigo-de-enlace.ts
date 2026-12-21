// Genera un código de enlace para instalar el conector (hasta que la app tenga el botón "Descargar conector").
// Uso: npx tsx scripts/codigo-de-enlace.ts --email a@x.com [--identidad Alanis]
import { parseArgs } from 'node:util';
import { db } from '../DataBase/db';
import { crearCodigoDeEnlace } from '../Services/Conector/SV_Conector';

const { values } = parseArgs({ options: { email: { type: 'string' }, identidad: { type: 'string' } } });
if (!values.email) throw new Error('Uso: --email a@x.com [--identidad Nombre]');
const { rows } = await db().query<{ id: string }>('select id from usuarios where lower(email) = lower($1)', [values.email]);
if (!rows[0]) throw new Error(`No existe el usuario ${values.email}`);
let identidad: string | null = null;
if (values.identidad) {
  const r = await db().query<{ id: string }>('select id from identidades where usuario_id = $1 and lower(nombre) like lower($2) and baja_at is null', [rows[0].id, `${values.identidad}%`]);
  if (r.rows.length !== 1) throw new Error(`La identidad "${values.identidad}" no existe o es ambigua (${r.rows.length}).`);
  identidad = r.rows[0].id;
}
const codigo = await crearCodigoDeEnlace(db(), rows[0].id, identidad);
console.log(`CODIGO ${codigo} (vence en 24 h, un solo uso). Renombrá el instalador a: NODAL-Conector-V2-ENLACE-${codigo}.exe`);
await db().end();
