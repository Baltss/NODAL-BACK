import { describe, expect, it } from 'vitest';
import type { Trade } from '../Trades/armar-trades';
import { armarCuentasProp, type ObservacionDeInventario, type ProgramaDeCuenta } from './armar-cuentas-prop';

const LUCID_EVAL: ProgramaDeCuenta = { codigoEmpresa: 'LUCID', producto: 'Flex', fase: 'Evaluation' };
const LUCID_FUNDED: ProgramaDeCuenta = { codigoEmpresa: 'LUCID', producto: 'Flex', fase: 'Funded' };
const TOPSTEP_EVAL: ProgramaDeCuenta = { codigoEmpresa: 'TOPSTEP', producto: 'Trading Combine', fase: 'Evaluation' };

const trade = (cuenta: string, dia: string, saldoInicial: number, saldoFinal: number, minimo: number): Trade => ({
  accountName: cuenta, connectionName: 'Lucid', direccion: 'Long', quantity: 1, instrumentos: ['NQ 03-27'], cantidadEjecuciones: 2,
  abiertoAt: `${dia}T15:00:00Z`, planoAt: `${dia}T15:10:00Z`, ultimoEventoAt: `${dia}T15:10:00Z`, asentadoAt: `${dia}T15:10:10Z`,
  estado: 'closed', eventoAperturaId: 1, saldoInicial, saldoFinal, resultado: saldoFinal - saldoInicial, minimoNetLiq: minimo, minimoNetLiqAt: null
});
const vista = (cuenta: string, at: string, saldo = 50_000): ObservacionDeInventario => ({ cuenta, at, saldo });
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
    const vida = unaCuenta(LUCID_EVAL, [trade('LFE05098109210055', '2026-12-02', 25_000, 1_000, 900)], 25_000);
    expect(vida).toMatchObject({ estado: 'viva', sinReglaDePiso: true });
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

  it('si la evaluación sigue apareciendo en Ninja, no pasó a Funded', () => {
    const vistas = [vista('LFE05098109210055', '2026-12-16T12:00:00Z'), vista('LFF05098109210021', '2026-12-17T12:00:00Z'),
      vista('LFE05098109210055', '2026-12-17T12:00:00Z', 53_200)];
    expect(armarCuentasProp(cuentas, trades, vistas).find((v) => v.cuenta === 'LFE05098109210055')?.estado).toBe('viva');
  });

  it('una cuenta comprada antes de observarla usa el saldo inicial de su programa, no el primero que vio Ninja', () => {
    const programa = { ...LUCID_FUNDED, tamanoCentavos: 5_000_000 };
    const vidas = armarCuentasProp(new Map([['LFF05096533610024', programa]]),
      [trade('LFF05096533610024', '2026-12-03', 51_300, 47_900, 47_850)], [vista('LFF05096533610024', '2026-12-02T12:00:00Z', 51_300)]);
    expect(vidas[0]).toMatchObject({ saldoInicialCentavos: 5_000_000, sinReglaDePiso: false, estado: 'quemada' });
  });
});
