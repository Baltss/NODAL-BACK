// Muestra, tal como llegaron, los datos crudos de Ninja de un usuario (solo lectura).
// Uso: npx tsx scripts/ver-crudos.ts --email a@x.com --desde 2026-12-24T00:00:00Z [--tipo execution|position|balance]
import { parseArgs } from 'node:util';
import { db } from '../DataBase/db';

const { values } = parseArgs({ options: { email: { type: 'string' }, desde: { type: 'string' }, tipo: { type: 'string' } } });
if (!values.email || !values.desde) throw new Error('Uso: --email a@x.com --desde AAAA-MM-DDTHH:MM:SSZ [--tipo execution|position|balance]');

const pcs = await db().query(
  `select c.id, c.version, c.identidad_id, c.creado_at, c.ultima_senal_at from conectores c join usuarios u on u.id = c.usuario_id
    where lower(u.email) = lower($1) order by c.creado_at`, [values.email]);
console.log('PCS', JSON.stringify(pcs.rows));
const ids = pcs.rows.map((r) => r.id);

const conteo = await db().query(
  `select tipo, cuenta, count(*)::int n, min(ocurrido_at) desde, max(ocurrido_at) hasta from ninja_eventos
    where conector_id = any($1) and ocurrido_at >= $2 group by 1, 2 order by 2, 1`, [ids, values.desde]);
console.log('CONTEO', JSON.stringify(conteo.rows));

const inv = await db().query(
  `select observado_at, cuentas from ninja_inventarios where conector_id = any($1) and observado_at >= $2 order by observado_at desc limit 1`, [ids, values.desde]);
console.log('INVENTARIO', JSON.stringify(inv.rows[0] ?? null));

const eventos = await db().query(
  `select payload from ninja_eventos where conector_id = any($1) and ocurrido_at >= $2 and ($3::text is null or tipo = $3)
    order by ocurrido_at, id`, [ids, values.desde, values.tipo ?? null]);
for (const e of eventos.rows) console.log('EVENTO', JSON.stringify(e.payload));
await db().end();
