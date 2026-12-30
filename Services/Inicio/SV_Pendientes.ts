import type { Incidencia } from '../../Domain/Incidencias/armar-incidencias';
import { periodoDe } from '../../Domain/Periodos/periodo';
import { saldosDelBroker } from '../Broker/SV_Broker';
import type { Titular } from '../Titular/SV_Titular';

/** Cuántas cosas de cada clase esperan al trader. Cada página muestra el detalle. */
export function pendientesDelTitular(titular: Titular) {
  const { estado, contable } = titular;
  const cerrados = new Set(contable.cierres.map((c) => c.periodo));
  const pendientes = new Map<Incidencia['codigo'] | 'sin_billetera' | 'libro_distinto', number>();
  for (const i of estado.incidencias) if (i.estado === 'abierta') pendientes.set(i.codigo, (pendientes.get(i.codigo) ?? 0) + 1);
  const sinBilletera = estado.flujos.filter((f) => f.billetera === null && !f.porRegistrar && !cerrados.has(periodoDe(f.at))).length;
  if (sinBilletera) pendientes.set('sin_billetera', sinBilletera);
  if (saldosDelBroker(titular).diferenciaCentavos) pendientes.set('libro_distinto', 1);
  return [...pendientes].map(([codigo, cantidad]) => ({ codigo, cantidad }));
}
