// Temporal: tolerancias reales para los escenarios (solo lectura).
import { db } from '../DataBase/db';
import { eventosDeUsuario, type NinjaEventoLeido } from '../Models/Ninja/MD_TB_NinjaEventos';
import { usuariosActivos } from '../Models/Usuarios/MD_TB_Usuarios';
import { leerCuentas } from '../Services/Trades/SV_Trades';
import { armarCoberturas } from '../Services/Coberturas/SV_Coberturas';
import { decisionesVigentes } from '../Models/Decisiones/MD_TB_Decisiones';
const PUNTO: Record<string, number> = { NQ: 20, MNQ: 2, ES: 50, MES: 5 };
const seg = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / 100) / 10;
const c2 = (v: number) => Math.round(v * 100) / 100;
for (const u of await usuariosActivos(db())) {
  const filas = await eventosDeUsuario(db(), u.id, '-infinity');
  const por = new Map<string, NinjaEventoLeido[]>();
  for (const f of filas) (por.get(f.account_name) ?? por.set(f.account_name, []).get(f.account_name)!).push(f);
  const r = armarCoberturas(leerCuentas(filas), await decisionesVigentes(db(), u.id));
  const cuenta: Record<string, number> = {};
  const contar = (k: string) => { cuenta[k] = (cuenta[k] ?? 0) + 1; };
  for (const t of r.trades.filter((t) => t.estado === 'closed' && t.resultado !== null)) {
    const f = por.get(t.accountName)!;
    const bal = f.filter((x) => x.event_type === 'balance' && typeof x.payload.realizedProfitLoss === 'number' && typeof x.payload.cashValue === 'number' && Number(x.payload.cashValue) > 0);
    const antes = bal.filter((x) => x.occurred_at < t.abiertoAt).at(-1), despues = bal.filter((x) => x.occurred_at >= t.abiertoAt && x.occurred_at <= (t.asentadoAt ?? t.ultimoEventoAt)).at(-1);
    let bruto = 0, neto = 0, contratos = 0; const vistas = new Set<string>();
    for (const x of f.filter((x) => x.event_type === 'execution' && x.occurred_at >= t.abiertoAt && x.occurred_at <= (t.planoAt ?? t.ultimoEventoAt))) {
      const id = String(x.payload.executionId); if (vistas.has(id)) continue; vistas.add(id);
      const s = /^buy/i.test(String(x.payload.orderAction)) ? 1 : -1, q = Number(x.payload.quantity);
      neto += s * q; contratos += q; bruto -= s * q * Number(x.payload.price) * (PUNTO[(x.instrument ?? '').split(' ')[0]] ?? 0);
    }
    const real = antes && despues ? c2(Number(despues.payload.realizedProfitLoss) - Number(antes.payload.realizedProfitLoss)) : null;
    const costo = neto === 0 ? c2(bruto - t.resultado!) : null;
    contar(`${t.rol} realizado ${real === null ? 'falta' : Math.abs(real - t.resultado!) < 0.01 ? 'igual' : 'distinto'} | costo ${costo === null ? 'incompleto' : costo >= 0 && costo <= contratos * 5 ? 'normal' : 'raro'}`);
    if (t.rol === 'broker' && (real === null || Math.abs(real - t.resultado!) >= 0.01 || costo === null || costo < 0 || costo > contratos * 5))
      console.log('AN DIF', t.accountName, t.abiertoAt, t.planoAt, 'efectivo', t.resultado, 'realizado', real, 'bruto', neto === 0 ? c2(bruto) : `neto ${neto}`, 'contratos', contratos);
    if (t.rol === 'prop' && real !== null && Math.abs(real - t.resultado!) >= 0.01 && costo !== null && costo >= 0 && costo <= contratos * 5) contar('prop: efectivo+ejecuciones coinciden, realizado no');
  }
  console.log('AN CUENTAS', u.nombre, JSON.stringify(cuenta));
  const cierre = (t: { planoAt: string | null; ultimoEventoAt: string }) => t.planoAt ?? t.ultimoEventoAt;
  const props = r.trades.filter((t) => t.rol === 'prop');
  for (const c of r.coberturas) {
    const b = c.broker, prev = r.trades.filter((t) => t.rol === 'broker' && t.accountName === b.accountName && t.abiertoAt < b.abiertoAt).at(-1);
    const pcierre = props.map(cierre).filter((x) => x <= b.abiertoAt).sort().at(-1);
    const abiertas = props.filter((p) => p.abiertoAt < b.abiertoAt && cierre(p) > b.abiertoAt).length;
    if (c.estado !== 'ready' || c.copiador.length) console.log('AN COB', c.estado, b.accountName, b.abiertoAt, b.direccion, b.quantity, b.instrumentos.join('+'), 'dura', seg(b.abiertoAt, cierre(b)), 'res', c.resultadoBrokerEnCentavos / 100,
      '| tras broker', prev ? seg(cierre(prev), b.abiertoAt) : '-', 'dir prev', prev?.direccion ?? '-', '| tras prop', pcierre ? seg(pcierre, b.abiertoAt) : '-', '| props abiertas', abiertas, '| copiador', c.copiador.map((x) => `${seg(cierre(b), x.abiertoAt)}s ${x.direccion} ${x.quantity} dura ${seg(x.abiertoAt, cierre(x))} ${x.resultado}`).join(' ; '));
    if (c.props.length) { contar(`apertura ${Math.min(30, Math.ceil(Math.max(...c.props.map((p) => Math.abs(seg(b.abiertoAt, p.abiertoAt))))))}s`);
      const dif = Math.max(...c.props.map((p) => seg(cierre(b), cierre(p)))); contar(`cierre prop-broker ${dif < -5 ? '<-5' : dif > 5 ? '>5' : '±5'}s`); }
  }
  console.log('AN TIEMPOS', u.nombre, JSON.stringify(Object.fromEntries(Object.entries(cuenta).filter(([k]) => /^(apertura|cierre)/.test(k)))));
  const ej = filas.filter((f) => f.event_type === 'execution').slice(-6);
  for (const e of ej) console.log('AN ORDEN', e.account_name, e.occurred_at, JSON.stringify(e.payload));
}
await db().end();
