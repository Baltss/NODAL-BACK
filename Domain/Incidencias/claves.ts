import type { Cobertura, TradeClasificado } from '../Cobertura/emparejar-broker-y-props';
import type { MovimientoDeDinero } from '../Dinero/detectar-movimientos-de-dinero';
import type { PropuestaDePayout } from '../Payouts/detectar-payouts';

/** Un trade se identifica por su cuenta y la hora del broker en que abrió. */
export const idDeTrade = (t: Pick<TradeClasificado, 'accountName' | 'abiertoAt'>) => `${t.accountName}@${t.abiertoAt}`;

/**
 * Clave estable de cada cosa sobre la que el trader puede decidir. La usan las
 * incidencias, el libro y las decisiones guardadas: es el único lugar que la arma.
 */
export const claves = {
  cobertura: (c: Pick<Cobertura, 'broker'>) => `cobertura:${idDeTrade(c.broker)}`,
  props: (grupo: readonly TradeClasificado[]) => `props:${idDeTrade(grupo[0])}`,
  dinero: (m: Pick<MovimientoDeDinero, 'cuenta' | 'hasta'>) => `dinero:${m.cuenta}@${m.hasta}`,
  payout: (p: Pick<PropuestaDePayout, 'cuenta' | 'at'>) => `payout:${p.cuenta}@${p.at}`,
  abierto: (t: TradeClasificado) => `abierto:${idDeTrade(t)}`,
  eliminado: (tradeId: string) => `eliminado:${tradeId}`,
  pase: (cuenta: string) => `pase:${cuenta}`,
  piso: (cuenta: string) => `piso:${cuenta}`,
  plan: (cuenta: string) => `plan:${cuenta}`,
  quema: (cuenta: string) => `quema:${cuenta}`,
  numerica: (cuenta: string) => `numerica:${cuenta}`,
  partida: 'punto_de_partida',
  precio: (cuenta: string) => `precio:${cuenta}`,
};
