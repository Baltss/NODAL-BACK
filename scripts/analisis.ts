// Temporal: saltos de efectivo sin P&L realizado en medio de un trade (solo lectura).
import { db } from '../DataBase/db';
import { eventosDeUsuario, type NinjaEventoLeido } from '../Models/Ninja/MD_TB_NinjaEventos';
import { usuariosActivos } from '../Models/Usuarios/MD_TB_Usuarios';
import { armarTrades } from '../Services/Trades/SV_Trades';
for (const u of await usuariosActivos(db())) {
  const filas = await eventosDeUsuario(db(), u.id, '-infinity');
  const por = new Map<string, NinjaEventoLeido[]>();
  for (const f of filas) (por.get(f.account_name) ?? por.set(f.account_name, []).get(f.account_name)!).push(f);
  const trades = armarTrades(filas);
  const cuantos: Record<string, number> = {};
  for (const t of trades) {
    const f = por.get(t.accountName)!; const fin = t.asentadoAt ?? t.ultimoEventoAt;
    const bal = f.filter((x) => x.event_type === 'balance' && Number(x.payload.cashValue) > 0 && typeof x.payload.realizedProfitLoss === 'number');
    const ej = f.filter((x) => x.event_type === 'execution').map((x) => Date.parse(x.occurred_at));
    const i0 = bal.findLastIndex((x) => x.occurred_at < t.abiertoAt);
    let acum = 0;
    for (let i = Math.max(1, i0 + 1); i < bal.length && bal[i].occurred_at <= fin; i += 1) {
      const [a, b] = [bal[i - 1], bal[i]];
      const d = Math.round((Number(b.payload.cashValue) - Number(a.payload.cashValue)) * 100) - Math.round((Number(b.payload.realizedProfitLoss) - Number(a.payload.realizedProfitLoss)) * 100);
      if (!d) continue;
      acum += d;
      const at = Date.parse(b.occurred_at); const cerca = Math.min(...ej.map((e) => Math.abs(e - at))) / 1000;
      const k = `${/^\d+$/.test(t.accountName) ? 'broker' : 'prop'} ${cerca <= 2 ? 'a menos de 2s de una ejecución' : cerca <= 10 ? '2 a 10s' : 'lejos'}`;
      cuantos[k] = (cuantos[k] ?? 0) + 1;
      if (cerca > 2) console.log('AN SALTO', t.accountName, 'trade', t.abiertoAt, 'at', b.occurred_at, 'd', d / 100, 'ejec a', cerca, 's | antes', a.occurred_at, a.payload.cashValue, a.payload.realizedProfitLoss, '| despues', b.payload.cashValue, b.payload.realizedProfitLoss, b.payload.netLiquidation, 'recon', a.payload.netLiquidation);
    }
    if (acum) { cuantos['trade que no compensa'] = (cuantos['trade que no compensa'] ?? 0) + 1; console.log('AN NETO', t.accountName, t.abiertoAt, t.planoAt, t.estado, acum / 100, 'res', t.resultado); }
  }
  console.log('AN FIN', u.nombre, trades.length, JSON.stringify(cuantos));
  if (u.nombre.startsWith('Baltazar')) for (const x of por.get('2234971')!.filter((x) => x.occurred_at >= '2026-12-11T16:22:40' && x.occurred_at <= '2026-12-11T16:32:00' && x.event_type !== 'balance')) console.log('AN CRUDO', x.occurred_at, x.event_type, x.payload.orderAction ?? x.payload.marketPosition, x.payload.quantity, x.payload.price ?? '', x.payload.orderId ?? '');
}
await db().end();
