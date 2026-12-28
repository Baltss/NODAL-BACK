// Una sola vez: pasa los payouts ya registrados de la clave vieja (hora de la lectura siguiente, que cambiaba)
// a la nueva (cierre del último trade). Se puede repetir: lo ya convertido no se toca.
import { db, transaccion } from '../DataBase/db';
import { claves } from '../Domain/Incidencias/claves';
import { cargarTitular } from '../Services/Titular/SV_Titular';

const { rows } = await db().query<{ id: number; usuario_id: string; clave: string }>(`select id, usuario_id, clave from decisiones where clave like 'payout:%' and anulada_at is null`);
for (const usuario of new Set(rows.map((r) => r.usuario_id))) await transaccion(async (cliente) => {
  await cliente.query('select 1 from usuarios where id = $1 for no key update', [usuario]);
  const { payouts } = (await cargarTitular(cliente, usuario)).estado;
  const nuevas = new Set(payouts.map(claves.payout));
  for (const d of rows.filter((r) => r.usuario_id === usuario && !nuevas.has(r.clave))) {
    const [, cuenta, hora] = /^payout:(.+?)@(.+)$/.exec(d.clave)!;
    const suyo = payouts.filter((p) => p.cuenta === cuenta && p.desde < hora).sort((a, b) => a.desde.localeCompare(b.desde)).at(-1);
    if (!suyo) { console.log(`SIN PAREJA ${d.clave}`); continue; }
    await cliente.query('update decisiones set clave = $1 where id = $2', [claves.payout(suyo), d.id]);
    console.log(`CONVERTIDA ${d.clave} -> ${claves.payout(suyo)} (${suyo.montoCentavos / 100})`);
  }
});
console.log(`payouts registrados: ${rows.length}`);
await db().end();
