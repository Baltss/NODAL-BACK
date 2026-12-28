import type { NinjaEventoNuevo } from '../Models/Ninja/MD_TB_NinjaEventos';

// Datos de prueba con la forma que manda el conector.
let n = 0;
export const evento = (pc: string, cuenta: string, tipo: NinjaEventoNuevo['tipo'], at: string, payload: Record<string, unknown>): NinjaEventoNuevo =>
  ({ conector_id: pc, event_id: `e${++n}`, tipo, cuenta, conexion: 'X', instrumento: tipo === 'balance' ? null : 'NQ 03-27', ocurrido_at: at, payload });
/** Un trade completo: saldo, entrada, posición, salida, plano y saldo final. */
export const trade = (pc: string, cuenta: string, dia: string, hhmm: string, direccion: 'Long' | 'Short', antes: number, despues: number) => {
  const t = (s: number) => new Date(Date.parse(`${dia}T${hhmm}:00.000Z`) + s * 1000).toISOString();
  const ejecucion = (s: number, orderAction: string, marketPosition: string) => evento(pc, cuenta, 'execution', t(s), { executionId: `x${++n}`, orderAction, marketPosition, quantity: 1, price: 21000 });
  const saldo = (s: number, v: number) => evento(pc, cuenta, 'balance', t(s), { cashValue: v, netLiquidation: v, unrealizedProfitLoss: 0, realizedProfitLoss: 0 });
  return [saldo(-60, antes), ejecucion(0, direccion === 'Long' ? 'Buy' : 'SellShort', direccion), evento(pc, cuenta, 'position', t(1), { marketPosition: direccion, quantity: 1 }),
    ejecucion(300, direccion === 'Long' ? 'Sell' : 'BuyToCover', direccion === 'Long' ? 'Short' : 'Long'), evento(pc, cuenta, 'position', t(301), { marketPosition: 'Flat', quantity: 0 }), saldo(302, despues)];
};
