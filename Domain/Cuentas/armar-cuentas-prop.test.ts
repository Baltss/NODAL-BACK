import { describe, expect, it } from 'vitest';
import type { Trade } from '../Trades/armar-trades';
import { armarCuentasProp, type ObservacionDeInventario, type ProgramaDeCuenta } from './armar-cuentas-prop';

const LUCID_EVAL: ProgramaDeCuenta = { codigoEmpresa: 'LUCID', producto: 'Flex', fase: 'Evaluation', tamanoCentavos: null };
const LUCID_FUNDED: ProgramaDeCuenta = { codigoEmpresa: 'LUCID', producto: 'Flex', fase: 'Funded', tamanoCentavos: null };
const TOPSTEP_EVAL: ProgramaDeCuenta = { codigoEmpresa: 'TOPSTEP', producto: 'Trading Combine', fase: 'Evaluation', tamanoCentavos: 5_000_000 };

const trade = (cuenta: string, dia: string, saldoInicial: number, saldoFinal: number, minimo: number): Trade => ({
  accountName: cuenta, connectionName: 'Lucid', direccion: 'Long', quantity: 1, instrumentos: ['NQ 03-27'], cantidadEjecuciones: 2, orden: null, dineroEnMedio: null,
  abiertoAt: `${dia}T15:00:00Z`, planoAt: `${dia}T15:10:00Z`, ultimoEventoAt: `${dia}T15:10:00Z`, asentadoAt: `${dia}T15:10:10Z`,
  estado: 'closed', eventoAperturaId: 1, saldoInicial, saldoFinal, resultado: saldoFinal - saldoInicial, minimoNetLiq: minimo, minimoNetLiqAt: null
});
const vista = (cuenta: string, at: string, saldo = 50_000): ObservacionDeInventario => ({ cuenta, at, saldo, de: '', conexion: 'Lucid' });
const unaCuenta = (programa: ProgramaDeCuenta, trades: Trade[], saldoInicial = 50_000) =>
  armarCuentasProp(new Map([['LFE05098109210055', programa]]), trades, [vista('LFE05098109210055', '2026-12-01T12:00:00Z', saldoInicial)])[0];

describe('armarCuentasProp: quemas', () => {
  it('se quema si toca el piso y cierra debajo (5 cuentas de Alanis, 02/12)', () => {
    const vida = unaCuenta(LUCID_EVAL, [trade('LFE05098109210055', '2026-12-02', 49_974.5, 47_714, 47_700)]);
    expect(vida).toMatchObject({ estado: 'quemada', quemadaAt: '2026-12-02T15:10:00Z' });
  });

  it('si toca el piso pero cierra arriba, sigue viva', () => {
    expect(unaCuenta(LUCID_EVAL, [trade('LFE05098109210055', '2026-12-02', 50_000, 48_100, 47_950)]).estado).toBe('viva');
  });

  it('el piso sube con el mejor cierre de los días anteriores (drawdown end of day)', () => {
    const vida = unaCuenta(TOPSTEP_EVAL, [
      trade('LFE05098109210055', '2026-12-02', 50_000, 51_000, 49_900),
      trade('LFE05098109210055', '2026-12-03', 51_000, 48_800, 48_700),
    ]);
    expect(vida.estado).toBe('quemada');
  });

  it('en Lucid Flex el piso nunca supera el saldo inicial + 100', () => {
    const vida = unaCuenta(LUCID_EVAL, [
      trade('LFE05098109210055', '2026-12-02', 50_000, 53_500, 49_900),
      trade('LFE05098109210055', '2026-12-03', 53_500, 50_150, 50_120),
    ]);
    expect(vida.estado).toBe('viva');
  });

  it('una cuenta de un tamaño sin regla de piso no se quema sola', () => {
    const vida = unaCuenta(LUCID_EVAL, [trade('LFE05098109210055', '2026-12-02', 100_000, 90_000, 89_000)], 100_000);
    expect(vida).toMatchObject({ estado: 'viva', pisoCentavos: null, faltaConfirmar: 'piso' });
  });
});

describe('armarCuentasProp: pase a Funded', () => {
  const cuentas = new Map([['LFE05098109210055', LUCID_EVAL], ['LFF05098109210021', LUCID_FUNDED], ['LFF05096653910031', LUCID_FUNDED]]);
  const trades = [trade('LFE05098109210055', '2026-12-16', 50_000, 53_200, 49_900)];

  it('la evaluación que llegó al objetivo y desapareció pasa a la funded con el mismo id personal (17/12)', () => {
    const vistas = [vista('LFE05098109210055', '2026-12-16T12:00:00Z'), vista('LFE05098109210055', '2026-12-16T20:00:00Z', 53_200),
      vista('LFF05096653910031', '2026-12-17T11:00:00Z'), vista('LFF05098109210021', '2026-12-17T12:00:00Z')]; // otra funded (otro id personal) aparece antes
    const vidas = armarCuentasProp(cuentas, trades, vistas);
    expect(vidas.find((v) => v.cuenta === 'LFE05098109210055')).toMatchObject({ estado: 'paso_a_funded', pasoA: 'LFF05098109210021' });
    expect(vidas.find((v) => v.cuenta === 'LFF05098109210021')).toMatchObject({ estado: 'viva', vieneDe: 'LFE05098109210055' });
    expect(vidas.find((v) => v.cuenta === 'LFF05096653910031')?.vieneDe).toBeNull();
  });

  it('el pase que indica el trader manda sobre el que hubiera armado la app', () => {
    const [E, F1, F2] = ['LFE05098109210055', 'LFF05098109210021', 'LFF05096653910031'];
    const vistas = [vista(E, '2026-12-16T12:00:00Z'), vista(E, '2026-12-16T20:00:00Z', 53_200), vista(F2, '2026-12-17T11:00:00Z'), vista(F1, '2026-12-17T12:00:00Z')];
    const de = (c: string) => armarCuentasProp(cuentas, trades, vistas, new Map([[E, { pasoA: F2 }]])).find((v) => v.cuenta === c)!;
    expect(de(E)).toMatchObject({ estado: 'paso_a_funded', pasoA: F2 });
    expect([de(F2).vieneDe, de(F1).vieneDe]).toEqual([E, null]);
    // Si esa funded ya no existe, vale lo que ve la app.
    expect(armarCuentasProp(cuentas, trades, vistas, new Map([[E, { pasoA: 'OTRA' }]])).find((v) => v.cuenta === E)!.pasoA).toBe(F1);
  });

  it('si la evaluación sigue apareciendo en Ninja, no pasó a Funded', () => {
    const vistas = [vista('LFE05098109210055', '2026-12-16T12:00:00Z'), vista('LFF05098109210021', '2026-12-17T12:00:00Z'),
      vista('LFE05098109210055', '2026-12-17T12:00:00Z', 53_200)];
    expect(armarCuentasProp(cuentas, trades, vistas).find((v) => v.cuenta === 'LFE05098109210055')?.estado).toBe('viva');
  });

  it('una cuenta comprada antes de observarla usa el saldo inicial de su programa, no el primero que vio Ninja', () => {
    const programa = { ...LUCID_FUNDED, tamanoCentavos: 5_000_000 };
    const vidas = armarCuentasProp(new Map([['LFF05096533610024', programa]]),
      [trade('LFF05096533610024', '2026-12-03', 51_300, 47_900, 47_850)], [vista('LFF05096533610024', '2026-12-02T12:00:00Z', 51_300)]);
    expect(vidas[0]).toMatchObject({ saldoInicialCentavos: 5_000_000, estado: 'quemada' });
  });
});

describe('armarCuentasProp: tamaño, plan y piso confirmado', () => {
  const C = 'LFE05098109210055';
  const HOY = new Date('2026-12-10T15:00:00Z');
  const armar = (programa: ProgramaDeCuenta, trades: Trade[], primerSaldo: number, confirmado = {}, ahora = HOY) =>
    armarCuentasProp(new Map([[C, programa]]), trades, [vista(C, '2026-12-01T12:00:00Z', primerSaldo)], new Map([[C, confirmado]]), ahora)[0];
  const FTMO: ProgramaDeCuenta = { codigoEmpresa: 'FTMO', producto: null, fase: 'Evaluation', tamanoCentavos: null };

  it('una Lucid de 25K se reconoce por su saldo y no se quema en el primer trade', () => {
    expect(armar(LUCID_EVAL, [trade(C, '2026-12-02', 25_000, 24_600, 24_500)], 25_000)).toMatchObject({ saldoInicialCentavos: 2_500_000, estado: 'viva', pisoCentavos: 2_400_000, faltaConfirmar: null, etapa: 2, seguidaDesdeElInicio: true });
    expect(armar(LUCID_EVAL, [trade(C, '2026-12-02', 25_000, 23_990, 23_980)], 25_000).estado).toBe('quemada');
  });

  it('una cuenta que ya venía operando pide su piso (LFE…066 de David, 10/12)', () => {
    // Cerró en 51.503 el 07/12, antes de que la app la siguiera: su piso real era 49.503.
    const quema = trade(C, '2026-12-09', 50_304.5, 49_410.5, 49_400);
    const vida = armar(LUCID_EVAL, [quema], 50_304.5);
    expect(vida).toMatchObject({ estado: 'viva', faltaConfirmar: 'piso', etapa: null });
    const piso = { at: '2026-12-08T15:00:00Z', centavos: 4_950_300 };
    expect(armar(LUCID_EVAL, [quema], 50_304.5, { piso })).toMatchObject({ estado: 'quemada', faltaConfirmar: null });
    // Lo confirmado vale desde ese día: no quema trades anteriores.
    expect(armar(LUCID_EVAL, [quema], 50_304.5, { piso: { ...piso, at: '2026-12-10T12:00:00Z' } })).toMatchObject({ estado: 'viva', pisoCentavos: 4_950_300 });
  });

  it('si el saldo ya alcanza para que el piso esté fijo, no hace falta preguntar', () => {
    expect(armar(LUCID_FUNDED, [], 52_800)).toMatchObject({ faltaConfirmar: null, pisoCentavos: 5_010_000 });
    expect(armar(LUCID_FUNDED, [], 51_900)).toMatchObject({ faltaConfirmar: 'piso', pisoCentavos: 4_990_000 });
  });

  it('el piso de hoy recién sube al día siguiente del cierre', () => {
    const trades = [trade(C, '2026-12-10', 50_000, 51_000, 49_900)];
    expect(armar(LUCID_EVAL, trades, 50_000).pisoCentavos).toBe(4_800_000);
    expect(armar(LUCID_EVAL, trades, 50_000, {}, new Date('2026-12-11T15:00:00Z')).pisoCentavos).toBe(4_900_000);
  });

  it('FTMO: sin el plan no se quema; Growth se quema en 48.000 y Pro por perder 1.000 en el día', () => {
    const cae = (hasta: number) => [trade(C, '2026-12-02', 50_000, hasta, hasta - 10)];
    expect(armar(FTMO, cae(47_500), 50_000)).toMatchObject({ estado: 'viva', faltaConfirmar: 'plan', pisoCentavos: null });
    expect(armar(FTMO, cae(48_900), 50_000, { plan: 'Growth' })).toMatchObject({ estado: 'viva', faltaConfirmar: null });
    expect(armar(FTMO, cae(47_900), 50_000, { plan: 'Growth' }).estado).toBe('quemada');
    expect(armar(FTMO, cae(48_900), 50_000, { plan: 'Pro' }).estado).toBe('quemada');
    expect(armar(FTMO, [trade(C, '2026-12-02', 50_000, 49_100, 49_050), trade(C, '2026-12-03', 49_100, 48_300, 48_200)], 50_000, { plan: 'Pro' }).estado).toBe('viva');
  });

  it('Tradeify Funded sigue al mejor cierre antes de fijarse', () => {
    const FUNDED: ProgramaDeCuenta = { codigoEmpresa: 'TRADEFY', producto: 'Select Flex', fase: 'Funded', tamanoCentavos: 5_000_000 };
    expect(armar(FUNDED, [trade(C, '2026-12-02', 50_000, 51_500, 49_900), trade(C, '2026-12-03', 51_500, 49_400, 49_300)], 50_000).estado).toBe('quemada');
  });

  it('Tradeify Funded: con el primer payout el piso pasa a 50.100, aunque el saldo no haya llegado; en Lucid no', () => {
    const TRADEIFY: ProgramaDeCuenta = { codigoEmpresa: 'TRADEFY', producto: 'Select Flex', fase: 'Funded', tamanoCentavos: 5_000_000 };
    const trades = [trade(C, '2026-12-02', 50_000, 51_500, 49_900), trade(C, '2026-12-04', 50_500, 50_050, 50_000)];
    const cobro = { primerPayoutAt: '2026-12-02T15:10:00Z' };
    expect(armar(TRADEIFY, trades, 50_000).estado).toBe('viva');
    expect(armar(TRADEIFY, trades, 50_000, cobro)).toMatchObject({ estado: 'quemada', pisoCentavos: 5_010_000 });
    expect(armar({ ...TRADEIFY, codigoEmpresa: 'LUCID', producto: 'Flex' }, trades, 50_000, cobro).estado).toBe('viva');
    // El mismo día del último trade todavía rige el piso de antes.
    expect(armar(TRADEIFY, trades.slice(0, 1), 50_000, { primerPayoutAt: '2026-12-02T15:10:00Z' }).quemadaAt).toBeNull();
  });

  it('pasó a Live gana aunque la firma la haya vaciado y parezca una quema', () => {
    const FUNDED: ProgramaDeCuenta = { codigoEmpresa: 'LUCID', producto: 'Flex', fase: 'Funded', tamanoCentavos: 5_000_000 };
    const trades = [trade(C, '2026-12-02', 50_000, 47_900, 47_800)];
    expect(armar(FUNDED, trades, 50_000).estado).toBe('quemada');
    expect(armar(FUNDED, trades, 50_000, { pasoALiveAt: '2026-12-05T12:00:00Z' })).toMatchObject({ estado: 'paso_a_live', quemadaAt: null, pasoALiveAt: '2026-12-05T12:00:00Z' });
  });

  it('el trader la puede marcar como quemada', () => {
    expect(armar(LUCID_EVAL, [trade(C, '2026-12-02', 50_000, 49_000, 48_900)], 50_000, { quemada: true })).toMatchObject({ estado: 'quemada', quemadaAt: '2026-12-02T15:10:00Z' });
  });
});

describe('armarCuentasProp: cuentas que dejan de aparecer', () => {
  const cuentas = new Map([['A1', LUCID_EVAL], ['A2', LUCID_EVAL], ['B1', LUCID_EVAL]]);
  const en = (de: string, conexion: string, cuenta: string, at: string) => ({ ...vista(cuenta, at), de, conexion });
  const estados = (vistas: ObservacionDeInventario[]) => Object.fromEntries(armarCuentasProp(cuentas, [], vistas).map((v) => [v.cuenta, v.estado]));

  it('una PC apagada no hace desaparecer sus cuentas', () => {
    expect(estados([en('ALANIS', 'Lucid', 'A1', '2026-12-18T20:00:00Z'), en('ALANIS', 'Lucid', 'A2', '2026-12-18T20:00:00Z'), en('MIA', 'Lucid', 'B1', '2026-12-24T20:00:00Z')]))
      .toEqual({ A1: 'viva', A2: 'viva', B1: 'viva' });
  });
  it('desaparece la que falta cuando su conexión sigue mostrando otras; no por otra conexión ni por una carga a medias', () => {
    expect(estados([en('PC', 'Lucid', 'A1', '2026-12-18T20:00:00Z'), en('PC', 'Lucid', 'A2', '2026-12-19T20:00:00Z'), en('PC', 'Lucid', 'B1', '2026-12-19T19:59:30Z')]))
      .toEqual({ A1: 'desaparecida', A2: 'viva', B1: 'viva' });
    expect(estados([en('PC', 'Lucid - Leandro', 'A1', '2026-12-18T20:00:00Z'), en('PC', 'Lucid', 'A2', '2026-12-19T20:00:00Z')])).toMatchObject({ A1: 'viva' });
  });
  it('si desapareció con el saldo en el piso se quemó, aunque su trade no haya llegado (LFE…111, 18/12)', () => {
    const quedoEn = (saldo: number) => armarCuentasProp(cuentas, [], [vista('A1', '2026-12-18T15:00:00Z'), vista('A1', '2026-12-18T20:00:00Z', saldo), vista('A2', '2026-12-24T20:00:00Z')])[0];
    expect(quedoEn(47_709.5)).toMatchObject({ estado: 'quemada', quemadaAt: '2026-12-18T20:00:00Z', saldoActualCentavos: 4_770_950 });
    expect(quedoEn(51_504.5).estado).toBe('desaparecida');
  });
  it('si otra PC la sigue mostrando, está viva', () => {
    expect(estados([en('PC', 'Lucid', 'A1', '2026-12-18T20:00:00Z'), en('PC', 'Lucid', 'A2', '2026-12-19T20:00:00Z'), en('OTRA', 'Lucid', 'A1', '2026-12-19T21:00:00Z')])).toMatchObject({ A1: 'viva' });
  });
});
