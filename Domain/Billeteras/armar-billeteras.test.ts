import { describe, expect, it } from 'vitest';
import { plataDelPeriodo } from '../Contabilidad/plata-del-periodo';
import type { Decision } from '../Decisiones/aplicar-decisiones';
import type { MovimientoDelLibro } from '../Libro/armar-libro';
import type { PayoutDecidido } from '../Payouts/detectar-payouts';
import { armarBilleteras, armarFlujos, type MovimientoCargado } from './armar-billeteras';

const BILLETERAS = [{ id: 'MM', nombre: 'Metamask', activa: true }, { id: 'BY', nombre: 'Bybit', activa: true }];
let n = 0;
const cargado = (tipo: MovimientoCargado['tipo'], billetera: string, at: string, centavos: number, v: Partial<MovimientoCargado> = {}): MovimientoCargado =>
  ({ id: `m${++n}`, tipo, billetera, at, centavos, destino: null, comisionCentavos: 0, nota: null, ...v });
const decidir = (clave: string, datos: Decision['datos']): Decision => ({ clave, solucion: 'cargar_precio', datos, motivo: 'x' });
const libro = (at: string, tipo: MovimientoDelLibro['tipo'], resultadoCentavos: number, saldoDespuesCentavos: number): MovimientoDelLibro =>
  ({ tipo, clave: `dinero:B@${at}`, fecha: at, cuentaBroker: 'B', resultadoCentavos, lineas: [], saldoDespuesCentavos });
const payout = (at: string, recibidoCentavos: number): PayoutDecidido => ({ cuenta: 'F', desde: at, at, montoCentavos: 200_000, diasGanadores: 5, cumpleRegla: true, confirmado: true, recibidoCentavos });

const VACIO = { partidaAt: '2026-12-01T03:00:00Z', libro: [], payouts: [], compradas: new Map<string, string>(), decisiones: [], movimientos: [] };
const armar = (v: Partial<Parameters<typeof armarFlujos>[0]>) => {
  const flujos = armarFlujos({ ...VACIO, ...v });
  return { flujos, ...armarBilleteras(BILLETERAS, v.movimientos ?? [], flujos) };
};
const saldo = (r: ReturnType<typeof armar>, id: string) => r.saldos.find((b) => b.id === id)!.saldoCentavos;

describe('billeteras', () => {
  it('asignar algo anterior al primer conteo no cambia lo que hay hoy: ya estaba en ese saldo', () => {
    const movimientos = [cargado('conteo', 'MM', '2026-12-29T15:00:00Z', 155_472)];
    const viejo = { payouts: [payout('2026-12-11T15:00:00Z', 178_842)], decisiones: [decidir('payout:F@2026-12-11T15:00:00Z', { recibidoCentavos: 178_842, billetera: 'MM' })] };
    const r = armar({ movimientos, ...viejo });
    expect(saldo(r, 'MM')).toBe(155_472);
    expect(r.saldos[0].inicialCentavos).toBe(155_472 - 178_842);
    expect(r.lineas.map((l) => [l.tipo, l.saldoDespuesCentavos])).toEqual([['payout', 155_472]]);
    // Uno posterior sí suma.
    expect(saldo(armar({ movimientos, payouts: [payout('2026-12-30T15:00:00Z', 178_842)], decisiones: [decidir('payout:F@2026-12-30T15:00:00Z', { billetera: 'MM' })] }), 'MM')).toBe(155_472 + 178_842);
  });

  it('un payout entra el día que llegó, no el que salió de la firma', () => {
    const r = armar({ movimientos: [cargado('conteo', 'MM', '2026-12-29T15:00:00Z', 0)], payouts: [payout('2026-12-28T15:00:00Z', 178_842)],
      decisiones: [decidir('payout:F@2026-12-28T15:00:00Z', { billetera: 'MM', at: '2026-12-30T15:00:00Z' })] });
    expect(saldo(r, 'MM')).toBe(178_842);
  });

  it('corregir el saldo anota como ajuste solo lo que ningún movimiento explica', () => {
    const r = armar({ movimientos: [cargado('conteo', 'MM', '2026-12-02T15:00:00Z', 100_000), cargado('retiro', 'MM', '2026-12-03T15:00:00Z', 30_000), cargado('conteo', 'MM', '2026-12-04T15:00:00Z', 69_500)] });
    expect(r.lineas.map((l) => [l.tipo, l.centavos, l.saldoDespuesCentavos])).toEqual([['retiro', -30_000, 70_000], ['ajuste', -500, 69_500]]);
    expect(r.totales).toContainEqual({ at: '2026-12-04T15:00:00Z', concepto: 'ajustes', centavos: -500 });
  });

  it('el depósito de Ale: salieron 5.000 de Bybit y llegaron 4.977 al broker', () => {
    const at = '2026-12-09T20:00:00Z';
    const r = armar({ movimientos: [cargado('conteo', 'BY', '2026-12-02T15:00:00Z', 600_000)], libro: [libro(at, 'deposito', 497_700, 497_700)],
      decisiones: [decidir(`dinero:B@${at}`, { dineroCentavos: 497_700, billetera: 'BY', comisionCentavos: 2_300 })] });
    expect(saldo(r, 'BY')).toBe(100_000);
    expect(r.totales).toEqual([{ at, concepto: 'comisiones', centavos: -2_300 }]);
  });

  it('un traspaso saca de una y pone en la otra, menos la comisión', () => {
    const r = armar({ movimientos: [cargado('conteo', 'MM', '2026-12-02T15:00:00Z', 100_000), cargado('conteo', 'BY', '2026-12-02T15:00:00Z', 0), cargado('traspaso', 'MM', '2026-12-03T15:00:00Z', 50_000, { destino: 'BY', comisionCentavos: 100 })] });
    expect([saldo(r, 'MM'), saldo(r, 'BY')]).toEqual([50_000, 49_900]);
    expect(r.lineas.map((l) => [l.billetera, l.otra, l.centavos])).toEqual([['MM', 'BY', -50_000], ['BY', 'MM', 49_900]]);
  });

  it('un movimiento del broker sin registrar queda marcado aparte de los que solo les falta la billetera', () => {
    const [a, b] = ['2026-12-09T20:00:00Z', '2026-12-10T20:00:00Z'];
    const { flujos } = armar({ libro: [libro(a, 'deposito', 1, 1), libro(b, 'retiro', -1, 0)], decisiones: [decidir(`dinero:B@${a}`, { dineroCentavos: 1 })] });
    expect(flujos.map((f) => [f.tipo, f.billetera, f.porRegistrar])).toEqual([['deposito', null, false], ['retiro_del_broker', null, true]]);
  });
});

describe('plataDelPeriodo', () => {
  /** Todas las combinaciones de movimiento y destino, en dos meses. */
  const casos = () => {
    const destinos = ['MM', 'BY', 'personal', undefined];
    const [compradas, payouts, movs, decisiones] = [new Map<string, string>(), [] as PayoutDecidido[], [] as MovimientoDelLibro[], [] as Decision[]];
    let saldoBroker = 1_000_000;
    const anotar = (at: string, tipo: MovimientoDelLibro['tipo'], c: number) => { saldoBroker += c; movs.push(libro(at, tipo, c, saldoBroker)); };
    destinos.forEach((billetera, i) => ['2026-12', '2027-01'].forEach((mes, j) => {
      const at = (h: number) => `${mes}-1${i}T${10 + h}:00:00Z`;
      compradas.set(`C${i}${j}`, at(1)); decisiones.push(decidir(`precio:C${i}${j}`, { precioCentavos: 13_415 + i, billetera }));
      payouts.push(payout(at(2), 178_842 + i)); decisiones.push(decidir(`payout:F@${at(2)}`, { billetera }));
      anotar(at(3), 'deposito', 50_000 + i); decisiones.push(decidir(`dinero:B@${at(3)}`, { billetera, comisionCentavos: 230 }));
      anotar(at(4), 'retiro', -70_000 - i); decisiones.push(decidir(`dinero:B@${at(4)}`, { billetera, comisionCentavos: 110 }));
      anotar(at(5), 'trade', 12_345 - i * 9_000);
    }));
    movs.sort((a, b) => a.fecha.localeCompare(b.fecha));
    saldoBroker = 1_000_000;
    const enOrden = movs.map((m) => ({ ...m, saldoDespuesCentavos: (saldoBroker += m.resultadoCentavos) }));
    const movimientos = [cargado('conteo', 'MM', '2026-12-12T15:00:00Z', 500_000), cargado('conteo', 'BY', '2026-12-20T15:00:00Z', 200_000), cargado('conteo', 'MM', '2027-01-20T15:00:00Z', 333_333),
      cargado('aporte', 'MM', '2026-12-15T15:00:00Z', 9_000), cargado('retiro', 'BY', '2027-01-05T15:00:00Z', 7_000), cargado('traspaso', 'BY', '2027-01-06T15:00:00Z', 5_000, { destino: 'MM', comisionCentavos: 60 })];
    return { compradas, payouts, libro: enOrden, decisiones, movimientos };
  };

  it('siempre cierra: lo que había, más lo que se movió, es lo que hay; y un mes empieza donde terminó el otro', () => {
    const datos = casos();
    const billeteras = armar(datos);
    const de = (mes: string) => {
      const [antes, durante] = [datos.libro.filter((m) => m.fecha.slice(0, 7) < mes), datos.libro.filter((m) => m.fecha.slice(0, 7) === mes)];
      const inicial = antes.at(-1)?.saldoDespuesCentavos ?? 1_000_000;
      return plataDelPeriodo(mes, { billeteras, brokerQuieto: 240_000, broker: { aperturaDelLibro: 1_000_000, inicial, final: durante.at(-1)!.saldoDespuesCentavos, trades: durante.filter((m) => m.tipo === 'trade').reduce((t, m) => t + m.resultadoCentavos, 0) } });
    };
    const [diciembre, enero] = [de('2026-12'), de('2027-01')];
    for (const p of [diciembre, enero]) {
      expect(p.inicial + p.trades + p.payouts + p.compras + p.aportes + p.retiros + p.comisiones + p.ajustes + p.sinAsignar).toBe(p.final);
      expect(p.brokerFinal + p.billeterasFinal).toBe(p.final);
      // Todos los conceptos participan: si uno quedara siempre en 0, el cierre no probaría nada.
      for (const concepto of ['trades', 'payouts', 'compras', 'aportes', 'retiros', 'comisiones', 'sinAsignar'] as const) expect(p[concepto], concepto).not.toBe(0);
    }
    expect(enero.ajustes).not.toBe(0);
    expect(enero.inicial).toBe(diciembre.final);
    expect(enero.billeterasFinal).toBe(billeteras.saldos.reduce((t, b) => t + b.saldoCentavos, 0));
    expect(enero.capital - diciembre.capital).toBe(enero.aportes + enero.retiros);
  });
});
