import { describe, expect, it } from 'vitest';
import type { VidaDeCuenta } from '../Cuentas/armar-cuentas-prop';
import type { MovimientoDelLibro } from '../Libro/armar-libro';
import { calcularComisionDeMesa, calcularGananciaRealizada } from './ganancia-realizada';

const PARTIDA = { at: '2026-12-01T12:00:00Z', arrastreHeredadoCentavos: 0 };
const vida = (cuenta: string, v: Partial<VidaDeCuenta> = {}) =>
  ({ cuenta, programa: { codigoEmpresa: 'LUCID', producto: 'Flex', fase: 'Evaluation', tamanoCentavos: 5_000_000 }, primeraVezAt: '2026-12-02T12:00:00Z', ultimaVezAt: '2026-12-20T12:00:00Z', estado: 'viva', quemadaAt: null, vieneDe: null, pasoA: null, ...v }) as unknown as VidaDeCuenta;
const linea = (fecha: string, cuenta: string, centavos: number) =>
  ({ fecha, tipo: 'trade', clave: fecha, cuentaBroker: 'B', resultadoCentavos: centavos, lineas: [{ cuenta, centavos }], saldoDespuesCentavos: 0 }) as MovimientoDelLibro;
const pago = (cuenta: string, at: string, montoCentavos: number, confirmado = true) =>
  ({ cuenta, desde: at, at, montoCentavos, confirmado, recibidoCentavos: montoCentavos });
const sin = (precios: Record<string, number> = {}) => new Map(Object.entries(precios));

describe('calcularGananciaRealizada', () => {
  it('un payout realiza solo lo que supera el arrastre de la cadena (precio + broker de la evaluación)', () => {
    const cuentas = [vida('E', { estado: 'paso_a_funded', pasoA: 'F' }), vida('F', { vieneDe: 'E', primeraVezAt: '2026-12-05T12:00:00Z' })];
    const libro = [linea('2026-12-03T15:00:00Z', 'E', -50_000), linea('2026-12-08T15:00:00Z', 'F', -40_000)];
    const r = calcularGananciaRealizada({ partida: PARTIDA, cuentas, libro, payouts: [pago('F', '2026-12-10T13:00:00Z', 200_000)], precios: sin({ E: 13_415 }) });
    // −134,15 − 500 − 400 + 2.000 = 965,85 realizado; la cadena queda en 0.
    expect(r.eventos).toEqual([{ fecha: '2026-12-10T13:00:00Z', cadena: 'E', tipo: 'payout', centavos: 96_585 }]);
    expect(r.cadenas[0]).toMatchObject({ cuentas: ['E', 'F'], acumuladoCentavos: 0, cerrada: false });
  });

  it('un payout que no cubre el arrastre no realiza nada y lo negativo sigue', () => {
    const r = calcularGananciaRealizada({ partida: PARTIDA, cuentas: [vida('F')], libro: [linea('2026-12-03T15:00:00Z', 'F', -300_000)],
      payouts: [pago('F', '2026-12-10T13:00:00Z', 200_000)], precios: sin({ F: 0 }) });
    expect(r.eventos).toEqual([]);
    expect(r.cadenas[0].acumuladoCentavos).toBe(-100_000);
  });

  it('una quema realiza todo lo acumulado; un payout sin confirmar o anterior al punto de partida no cuenta', () => {
    const cuentas = [vida('E', { estado: 'quemada', quemadaAt: '2026-12-04T16:00:00Z' })];
    const libro = [linea('2026-11-30T15:00:00Z', 'E', 999_999), linea('2026-12-04T16:00:00Z', 'E', 205_000)];
    const r = calcularGananciaRealizada({ partida: PARTIDA, cuentas, libro, payouts: [pago('E', '2026-12-03T13:00:00Z', 50_000, false)], precios: sin({ E: 13_415 }) });
    expect(r.eventos).toEqual([{ fecha: '2026-12-04T16:00:00Z', cadena: 'E', tipo: 'quema', centavos: 191_585 }]);
    expect(r.cadenas[0]).toMatchObject({ cerrada: true, acumuladoCentavos: 0 });
  });

  it('el trade que quema la cuenta cierra en el broker unos segundos después: su resultado entra en la quema', () => {
    const cuentas = [vida('E', { estado: 'quemada', quemadaAt: '2026-12-04T16:00:00Z' })];
    const r = calcularGananciaRealizada({ partida: PARTIDA, cuentas, libro: [linea('2026-12-03T15:00:00Z', 'E', -30_000), linea('2026-12-04T16:00:07Z', 'E', 205_000)], payouts: [], precios: sin({ E: 13_510 }) });
    expect(r.eventos).toEqual([{ fecha: '2026-12-04T16:00:07Z', cadena: 'E', tipo: 'quema', centavos: 161_490 }]);
    expect(r.cadenas[0]).toMatchObject({ cerrada: true, acumuladoCentavos: 0 });
  });

  it('nada se pierde: lo realizado más lo abierto es todo lo que pasó, en cualquier orden', () => {
    const cuentas = [vida('Q', { estado: 'quemada', quemadaAt: '2026-12-04T16:00:00Z' }), vida('E', { estado: 'paso_a_funded', pasoA: 'F' }), vida('F', { vieneDe: 'E', estado: 'quemada', quemadaAt: '2026-12-10T16:00:00Z' }), vida('V')];
    const libro = ['Q', 'E', 'F', 'V'].flatMap((c, i) => ['03T15:00:00', '04T15:59:59', '04T16:00:01', '10T15:00:00', '10T16:00:30'].map((t, j) => linea(`2026-12-${t}Z`, c, (i + 1) * 1_000 * (j % 2 ? -7 : 11))));
    const payouts = [pago('F', '2026-12-09T13:00:00Z', 178_842), pago('V', '2026-12-09T13:00:00Z', 1)];
    const r = calcularGananciaRealizada({ partida: PARTIDA, cuentas, libro, payouts, precios: sin({ Q: 13_510, E: 13_510, V: 13_510 }) });
    const total = libro.reduce((t, m) => t + m.resultadoCentavos, 0) + 178_843 - 3 * 13_510;
    expect(r.eventos.reduce((t, e) => t + e.centavos, 0) + r.cadenas.reduce((t, c) => t + c.acumuladoCentavos, 0)).toBe(total);
    expect(r.cadenas.filter((c) => c.cerrada).every((c) => c.acumuladoCentavos === 0)).toBe(true);
  });

  it('una cuenta comprada sin precio cargado queda marcada; una heredada no necesita precio', () => {
    const r = calcularGananciaRealizada({ partida: PARTIDA, cuentas: [vida('N'), vida('H', { primeraVezAt: '2026-11-20T12:00:00Z' })], libro: [], payouts: [], precios: sin() });
    expect(r.cadenas.map((c) => [c.cuentas[0], c.heredada, c.sinPrecio])).toEqual([['N', false, true], ['H', true, false]]);
  });

  it('una que ya tenía y se vio después (PC apagada) es heredada: sin precio, y su ganancia recupera el arrastre', () => {
    const cuentas = [vida('T', { estado: 'quemada', quemadaAt: '2026-12-05T16:00:00Z' })];
    const datos = { partida: { at: PARTIDA.at, arrastreHeredadoCentavos: 300_000 }, cuentas, libro: [linea('2026-12-05T16:00:00Z', 'T', 120_000)], payouts: [], precios: sin({ T: 13_510 }) };
    const total = (r: ReturnType<typeof calcularGananciaRealizada>) => r.eventos.reduce((t, e) => t + e.centavos, 0);
    expect(total(calcularGananciaRealizada({ ...datos, yaLasTenia: new Set(['T']) }))).toBe(120_000 - 300_000);
    expect(calcularGananciaRealizada({ ...datos, yaLasTenia: new Set(['T']) }).eventos).toContainEqual({ fecha: '2026-12-05T16:00:00Z', cadena: 'T', tipo: 'arrastre_recuperado', centavos: -120_000 });
    expect(calcularGananciaRealizada(datos).cadenas[0].heredada).toBe(false);
  });

  it('pasar a Live cierra la cuenta sin quemarla; un payout que llega el mes siguiente cuenta entero en su mes', () => {
    const live = vida('F', { estado: 'paso_a_live', pasoALiveAt: '2026-12-20T12:00:00Z' });
    const calcular = (...payouts: ReturnType<typeof pago>[]) => calcularGananciaRealizada({ partida: PARTIDA, cuentas: [live], libro: [linea('2026-12-03T15:00:00Z', 'F', -40_000)], payouts, precios: sin({ F: 0 }) });
    const [antes, despues] = [calcular(pago('F', '2026-12-18T12:00:00Z', 450_000)), calcular(pago('F', '2027-01-04T12:00:00Z', 450_000))];
    expect(antes.eventos.map((e) => [e.fecha.slice(0, 7), e.tipo, e.centavos])).toEqual([['2026-12', 'payout', 410_000], ['2026-12', 'pase_a_live', 0]]);
    expect(despues.eventos.map((e) => [e.fecha.slice(0, 7), e.tipo, e.centavos])).toEqual([['2026-12', 'pase_a_live', -40_000], ['2027-01', 'payout', 450_000]]);
    for (const r of [antes, despues]) expect(r.cadenas[0]).toMatchObject({ cerrada: true, acumuladoCentavos: 0 });
  });

  it('una funded no se compra: aunque se le haya cargado un precio no cuenta, y falta decir de dónde viene', () => {
    const funded = vida('F', { programa: { codigoEmpresa: 'LUCID', producto: 'Flex', fase: 'Funded', tamanoCentavos: 5_000_000 } });
    expect(calcularGananciaRealizada({ partida: PARTIDA, cuentas: [funded], libro: [], payouts: [], precios: new Map([['F', 13_415]]) }).cadenas[0]).toMatchObject({ comprada: false, sinPrecio: false, sinOrigen: true, heredada: false, acumuladoCentavos: 0 });
    expect(calcularGananciaRealizada({ partida: PARTIDA, cuentas: [funded], libro: [], payouts: [], precios: sin(), yaLasTenia: new Set(['F']) }).cadenas[0]).toMatchObject({ sinOrigen: false, heredada: true });
  });

  it('lo realizado por heredadas recupera primero el arrastre heredado; al cerrarse la última heredada, el resto se pierde', () => {
    const partida = { at: PARTIDA.at, arrastreHeredadoCentavos: 300_000 };
    const cuentas = [
      vida('H1', { primeraVezAt: '2026-11-20T12:00:00Z', estado: 'quemada', quemadaAt: '2026-12-05T16:00:00Z' }),
      vida('H2', { primeraVezAt: '2026-11-20T12:00:00Z', estado: 'quemada', quemadaAt: '2026-12-09T16:00:00Z' }),
      vida('N', { estado: 'quemada', quemadaAt: '2026-12-06T16:00:00Z' }),
    ];
    const libro = [linea('2026-12-05T16:00:00Z', 'H1', 120_000), linea('2026-12-06T16:00:00Z', 'N', 500_000), linea('2026-12-09T16:00:00Z', 'H2', -10_000)];
    const r = calcularGananciaRealizada({ partida, cuentas, libro, payouts: [], precios: sin({ N: 0 }) });
    expect(r.eventos.filter((e) => e.tipo.startsWith('arrastre'))).toEqual([
      { fecha: '2026-12-05T16:00:00Z', cadena: 'H1', tipo: 'arrastre_recuperado', centavos: -120_000 },
      { fecha: '2026-12-09T16:00:00Z', cadena: '', tipo: 'arrastre_perdido', centavos: -180_000 },
    ]);
    // Lo de una cuenta comprada después (N) no recupera arrastre heredado.
    expect(r.eventos.reduce((t, e) => t + e.centavos, 0)).toBe(120_000 + 500_000 - 10_000 - 300_000);
    expect(r.arrastrePendienteCentavos).toBe(0);
  });

  it('mientras quede una heredada viva, el arrastre no recuperado queda pendiente', () => {
    const partida = { at: PARTIDA.at, arrastreHeredadoCentavos: 300_000 };
    const r = calcularGananciaRealizada({ partida, cuentas: [vida('H', { primeraVezAt: '2026-11-20T12:00:00Z' })], libro: [], payouts: [], precios: sin() });
    expect(r.eventos).toEqual([]);
    expect(r.arrastrePendienteCentavos).toBe(300_000);
  });
});

describe('calcularComisionDeMesa', () => {
  it('aplica los tramos y topes', () => {
    expect(calcularComisionDeMesa(-1).centavos).toBe(0);
    expect(calcularComisionDeMesa(999_999).centavos).toBe(440_000);
    expect(calcularComisionDeMesa(500_000).centavos).toBe(250_000);
    expect(calcularComisionDeMesa(1_400_000).centavos).toBe(550_000);
    expect(calcularComisionDeMesa(2_000_000).centavos).toBe(700_000);
    expect(calcularComisionDeMesa(4_000_000).centavos).toBe(1_000_000);
  });
});

describe('calcularComisionDeMesa: acuerdo individual', () => {
  it('reemplaza a los tramos, también cuando es 0', () => {
    expect(calcularComisionDeMesa(100_005, 4_000)).toEqual({ centavos: 40_002, etiqueta: '40%' });
    expect(calcularComisionDeMesa(100_000, 0)).toEqual({ centavos: 0, etiqueta: '0%' });
    expect(calcularComisionDeMesa(-100_000, 4_000).centavos).toBe(0);
    expect(calcularComisionDeMesa(100_000, null).centavos).toBe(50_000);
  });
});
