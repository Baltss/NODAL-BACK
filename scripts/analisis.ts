// Temporal: qué cambia en los datos reales (solo lectura).
import { db } from '../DataBase/db';
import { usuariosActivos } from '../Models/Usuarios/MD_TB_Usuarios';
import { datosDeNinja } from '../Services/Titular/SV_DatosDeNinja';
import { titularDeHoy } from '../Services/Titular/SV_Titular';
import { conciliar } from '../Domain/Cobertura/conciliar-a-mano';
import { clasificarTrades } from '../Services/Coberturas/SV_Coberturas';
import { brokerDelTitular } from '../Services/Broker/SV_Broker';
for (const u of await usuariosActivos(db())) {
  const t = await titularDeHoy(db(), u.id);
  for (const x of t.estado.trades.filter((x) => x.dineroEnMedio)) console.log('AN MEDIO', x.accountName, x.abiertoAt, x.planoAt, 'res', x.resultado, JSON.stringify(x.dineroEnMedio), x.saldoInicial, x.saldoFinal);
  const estados: Record<string, number> = {};
  for (const c of t.estado.coberturas) {
    const k = `${c.estado}${c.manual ? ' a mano' : ''}`; estados[k] = (estados[k] ?? 0) + 1;
    if (c.copiador.length || c.props.some((p) => p.estado !== 'closed')) console.log('AN COB', c.estado, c.broker.accountName, c.broker.abiertoAt, c.resultadoBrokerEnCentavos / 100, 'props', c.props.map((p) => p.accountName.slice(-3) + (p.estado === 'closed' ? '' : '*')).join(','), 'copiador', c.copiador.map((x) => `${x.abiertoAt} ${x.resultado}`).join(';'));
  }
  const r = conciliar(clasificarTrades((await datosDeNinja(db(), u.id)).cuentas, t.decisiones), t.decisiones);
  console.log('AN CURSO', JSON.stringify(r.enCurso.map((g) => [g.broker.accountName, g.broker.abiertoAt, g.broker.orden, g.props.length])), 'abiertos', JSON.stringify(r.abiertos.map((x) => [x.accountName, x.abiertoAt])));
  const b = await brokerDelTitular(db(), u.id, '2026-12');
  console.log('AN FIN', u.nombre, JSON.stringify(estados), 'props sin broker', t.estado.propsSinBroker.length, 'saldo', b.saldoCentavos / 100, 'dif', b.diferenciaCentavos, 'trades', b.resultadoTradesCentavos / 100, 'dep', b.depositosCentavos / 100, 'ret', b.retirosCentavos / 100, 'pend', JSON.stringify(b.pendientes.map((p) => [p.at, p.resultadoCentavos / 100])));
}
await db().end();
