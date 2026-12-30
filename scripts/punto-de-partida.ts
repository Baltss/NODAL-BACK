// Punto de partida de un usuario que ya operaba antes de NODAL v2 (migración de datos):
// lo fija en el momento desde el que se importaron sus datos, no en "ahora".
// Uso: npx tsx scripts/punto-de-partida.ts --email a@x.com --at 2026-12-01T03:00:00Z
import { parseArgs } from 'node:util';
import { db, transaccion } from '../DataBase/db';
import { insertarDecision } from '../Models/Decisiones/MD_TB_Decisiones';

const { values } = parseArgs({ options: { email: { type: 'string' }, at: { type: 'string' } } });
if (!values.email || !values.at || Number.isNaN(Date.parse(values.at))) throw new Error('Uso: --email a@x.com --at AAAA-MM-DDTHH:MM:SSZ');

const { rows } = await db().query<{ id: string }>('select id from usuarios where lower(email) = lower($1)', [values.email]);
if (!rows[0]) throw new Error(`No existe el usuario ${values.email}`);
const decision = { clave: 'punto_de_partida', solucion: 'confirmar_punto_de_partida' as const,
  datos: { at: new Date(values.at).toISOString(), declaradas: [] }, motivo: 'Migración: inicio de los datos importados' };
await transaccion(async (cliente) => {
  await insertarDecision(cliente, rows[0].id, rows[0].id, decision);
  await cliente.query(`insert into auditoria (usuario_id, accion, objetivo, datos) values ($1, 'decision', $2, $3)`, [rows[0].id, decision.clave, JSON.stringify(decision)]);
});
console.log(`${values.email}: punto de partida ${decision.datos.at}`);
await db().end();
