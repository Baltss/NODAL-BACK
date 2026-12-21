import type { Cobertura, TradeClasificado } from '../Cobertura/emparejar-broker-y-props';
import type { MovimientoDeDinero } from '../Dinero/detectar-movimientos-de-dinero';
import type { PropuestaDePayout } from '../Payouts/detectar-payouts';

/**
 * Clave estable de cada cosa sobre la que el trader puede decidir. La usan las
 * incidencias, el libro y las decisiones guardadas: es el único lugar que la arma.
 */
export const claves = {
  cobertura: (c: Pick<Cobertura, 'broker'>) => `cobertura:${c.broker.accountName}@${c.broker.abiertoAt}`,
  props: (grupo: readonly TradeClasificado[]) => `props:${grupo[0].accountName}@${grupo[0].abiertoAt}`,
  dinero: (m: Pick<MovimientoDeDinero, 'cuenta' | 'hasta'>) => `dinero:${m.cuenta}@${m.hasta}`,
  payout: (p: Pick<PropuestaDePayout, 'cuenta' | 'at'>) => `payout:${p.cuenta}@${p.at}`,
  abierto: (t: TradeClasificado) => `abierto:${t.accountName}@${t.abiertoAt}`,
  pase: (cuenta: string) => `pase:${cuenta}`,
  piso: (cuenta: string) => `piso:${cuenta}`,
  numerica: (cuenta: string) => `numerica:${cuenta}`,
  partida: 'punto_de_partida',
  precio: (cuenta: string) => `precio:${cuenta}`,
};
