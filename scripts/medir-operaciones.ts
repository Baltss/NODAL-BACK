// Mide y resume lo que devuelve la página de Operaciones para un usuario (solo lectura).
// Uso: npx tsx scripts/medir-operaciones.ts --email a@x.com [--periodo 2026-12]
import { parseArgs } from 'node:util';
import { db } from '../DataBase/db';
import { eventosDeUsuario } from '../Models/Ninja/MD_TB_NinjaEventos';
import { vistasDeCuentas } from '../Models/Ninja/MD_TB_NinjaInventarios';
import { armarTrades } from '../Services/Trades/SV_Trades';
import { leerPeriodo, operacionesDelTitular } from '../Services/Operaciones/SV_Operaciones';

const { values } = parseArgs({ options: { email: { type: 'string' }, periodo: { type: 'string' } } });
const { rows } = await db().query<{ id: string }>('select id from usuarios where lower(email) = lower($1)', [values.email]);
if (!rows[0]) throw new Error(`No existe el usuario ${values.email}`);
const etapa = async <T>(nombre: string, fn: () => Promise<T> | T) => {
  const inicio = Date.now();
  const r = await fn();
  console.log(`ETAPA ${nombre} ${Date.now() - inicio} ms${Array.isArray(r) ? `, ${r.length} filas` : ''}, memoria ${Math.round(process.memoryUsage().rss / 1e6)} MB`);
  return r;
};
await etapa('inventarios', () => vistasDeCuentas(db(), rows[0].id, '2000-01-01'));
const filas = await etapa('eventos', () => eventosDeUsuario(db(), rows[0].id, '2000-01-01'));
await etapa('trades', () => armarTrades(filas));
for (let i = 0; i < 2; i += 1) {
  const inicio = Date.now();
  const r = await operacionesDelTitular(db(), rows[0].id, leerPeriodo(values.periodo));
  const cuantos = new Map<string, number>();
  for (const t of r.trades) cuantos.set(t.estado, (cuantos.get(t.estado) ?? 0) + 1);
  console.log(`OPERACIONES ${Date.now() - inicio} ms | ${Math.round(JSON.stringify(r).length / 1024)} kB | ${r.conciliaciones.length} conciliaciones (${r.conciliaciones.filter((c) => c.cuentasSinTrade.length || c.decision).length} a mano) | ` +
    `${r.trades.length} trades: ${[...cuantos].map(([e, n]) => `${e} ${n}`).join(', ')} | ${r.cuentas.length} cuentas, con identidad ${r.cuentas.filter((c) => c.identidad).length} | memoria ${Math.round(process.memoryUsage().rss / 1e6)} MB`);
}
await db().end();
