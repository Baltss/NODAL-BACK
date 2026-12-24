import { describe, expect, it } from 'vitest';
import type { Incidencia } from '../Incidencias/armar-incidencias';
import type { MovimientoDelLibro } from '../Libro/armar-libro';
import type { VidaDeCuenta } from '../Cuentas/armar-cuentas-prop';
import { aplicarDecisionesALosPayouts, aplicarDecisionesALasCuentas, aplicarDecisionesAlLibro, resolverIncidencias, tiposConfirmados, validarDecision, type Decision } from './aplicar-decisiones';

const mov = (m: Partial<MovimientoDelLibro> & Pick<MovimientoDelLibro, 'tipo' | 'clave'>): MovimientoDelLibro =>
  ({ fecha: '2026-12-09T18:10:24Z', cuentaBroker: '2215640', resultadoCentavos: 0, lineas: [], saldoDespuesCentavos: 0, ...m });
const decision = (clave: string, solucion: Decision['solucion'], datos: Decision['datos'] = {}): Decision => ({ clave, solucion, datos, motivo: 'probado' });

describe('aplicarDecisionesAlLibro', () => {
  it('un retiro que en realidad fue un trade no informado se reclasifica sin tocar el saldo', () => {
    const libro = [mov({ tipo: 'retiro', clave: 'dinero:2215640@z', resultadoCentavos: -197_296, saldoDespuesCentavos: 1_815_330 })];
    expect(aplicarDecisionesAlLibro(libro, [decision('dinero:2215640@z', 'es_un_trade_no_informado')])[0])
      .toMatchObject({ tipo: 'trade_no_informado', saldoDespuesCentavos: 1_815_330 });
  });
});

describe('validarDecision y resolverIncidencias', () => {
  const incidencia = { clave: 'payout:LFF@t', codigo: 'payout', soluciones: ['confirmar_payout', 'no_es_payout'], estado: 'abierta' } as unknown as Incidencia;

  it('solo acepta una salida que la incidencia ofrece', () => {
    expect(validarDecision([incidencia], decision('payout:LFF@t', 'confirmar_payout'))).toBeNull();
    expect(validarDecision([incidencia], decision('payout:LFF@t', 'confirmar_movimiento'))).toBe('Esa solución no corresponde a esta incidencia.');
    const sola = { ...incidencia, clave: 'cobertura:x', soluciones: ['conciliar'] } as Incidencia;
    expect(validarDecision([sola], decision('cobertura:x', 'conciliar'))).toMatch(/desde Operaciones/);
    expect(validarDecision([incidencia], decision('payout:otra', 'confirmar_payout'))).toMatch(/No existe/);
    expect(validarDecision([incidencia], { ...decision('payout:LFF@t', 'confirmar_payout'), motivo: ' ' })).toBe('Falta el motivo.');
  });

  it('una incidencia con decisión queda resuelta', () => {
    expect(resolverIncidencias([incidencia], [decision('payout:LFF@t', 'confirmar_payout')])[0].estado).toBe('resuelta');
  });
});

describe('decisiones sobre cuentas', () => {
  it('el trader indica a qué funded pasó una evaluación (LFE…240044)', () => {
    const vidas = [{ cuenta: 'LFE05098517240044', estado: 'desaparecida', pasoA: null, vieneDe: null }, { cuenta: 'LFF05098517240016', estado: 'viva', pasoA: null, vieneDe: null }] as unknown as VidaDeCuenta[];
    const [evaluacion, funded] = aplicarDecisionesALasCuentas(vidas, [decision('pase:LFE05098517240044', 'indicar_cuenta_funded', { funded: 'LFF05098517240016' })]);
    expect(evaluacion).toMatchObject({ estado: 'paso_a_funded', pasoA: 'LFF05098517240016' });
    expect(funded).toMatchObject({ vieneDe: 'LFE05098517240044' });
  });

  it('una cuenta numérica confirmada como prop (FTMO de Lorena) deja de tomarse como broker', () => {
    expect(tiposConfirmados([decision('numerica:2423255', 'confirmar_tipo_de_cuenta', { tipo: 'prop' })]).get('2423255')).toBe('prop');
  });
});

describe('aplicarDecisionesALosPayouts', () => {
  const pago = (cuenta: string, cumpleRegla: boolean) => ({ cuenta, at: '2026-12-09T13:00:00Z', montoCentavos: 200_000, diasGanadores: 5, cumpleRegla });
  it('confirmar marca el payout aunque no cumpla la regla; "no es payout" lo saca; sin decisión queda pendiente', () => {
    const decisiones = [
      { clave: 'payout:A@2026-12-09T13:00:00Z', solucion: 'confirmar_payout' as const, datos: {}, motivo: '' },
      { clave: 'payout:B@2026-12-09T13:00:00Z', solucion: 'no_es_payout' as const, datos: {}, motivo: '' },
    ];
    expect(aplicarDecisionesALosPayouts([pago('A', false), pago('B', true), pago('C', true)], decisiones)
      .map((p) => [p.cuenta, p.confirmado])).toEqual([['A', true], ['C', false]]);
  });
});
