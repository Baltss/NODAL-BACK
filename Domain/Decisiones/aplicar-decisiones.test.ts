import { describe, expect, it } from 'vitest';
import type { Incidencia } from '../Incidencias/armar-incidencias';
import type { VidaDeCuenta } from '../Cuentas/armar-cuentas-prop';
import { aplicarDecisionesALosPayouts, aplicarDecisionesALasCuentas, aplicarDecisionesAlDinero, resolverIncidencias, tiposConfirmados, validarDecision, type Decision } from './aplicar-decisiones';

const decision = (clave: string, solucion: Decision['solucion'], datos: Decision['datos'] = {}): Decision => ({ clave, solucion, datos, motivo: 'probado' });

describe('aplicarDecisionesAlDinero', () => {
  const m = { cuenta: '2234971', desde: '2026-12-18T20:21:05Z', at: '2026-12-24T14:15:00Z', efectivoCentavos: 437_752, tradeNoInformadoCentavos: 0, tipo: 'deposito' as const };
  const registrar = (dineroCentavos: number, tradesCentavos: number) => [decision('dinero:2234971@2026-12-18T20:21:05Z', 'confirmar_movimiento', { dineroCentavos, tradesCentavos })];

  it('sin registrar queda todo pendiente; registrado, nada', () => {
    expect(aplicarDecisionesAlDinero([m], [])[0]).toMatchObject({ registrado: null, pendienteCentavos: 437_752 });
    expect(aplicarDecisionesAlDinero([m], registrar(300_000, 137_752))[0]).toMatchObject({ registrado: { dineroCentavos: 300_000, tradesCentavos: 137_752 }, pendienteCentavos: 0 });
  });
  it('si después entra más plata, solo la diferencia vuelve a quedar pendiente', () => {
    expect(aplicarDecisionesAlDinero([{ ...m, at: '2026-12-26T14:00:00Z', efectivoCentavos: 537_752 }], registrar(437_752, 0))[0].pendienteCentavos).toBe(100_000);
  });
});

describe('validarDecision y resolverIncidencias', () => {
  const incidencia = { clave: 'payout:LFF@t', codigo: 'payout', soluciones: ['confirmar_payout', 'no_es_payout'], estado: 'abierta' } as unknown as Incidencia;

  it('solo acepta una salida que la incidencia ofrece', () => {
    expect(validarDecision([incidencia], decision('payout:LFF@t', 'confirmar_payout'))).toBeNull();
    expect(validarDecision([incidencia], decision('payout:LFF@t', 'cargar_precio'))).toBe('Esa solución no corresponde a esta incidencia.');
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
  const pago = (cuenta: string, cumpleRegla: boolean) => ({ cuenta, desde: '2026-12-09T13:00:00Z', at: '2026-12-10T13:00:00Z', montoCentavos: 200_000, diasGanadores: 5, cumpleRegla });
  it('confirmar marca el payout aunque no cumpla la regla; "no es payout" lo saca; sin decisión queda pendiente', () => {
    const decisiones = [
      { clave: 'payout:A@2026-12-09T13:00:00Z', solucion: 'confirmar_payout' as const, datos: {}, motivo: '' },
      { clave: 'payout:B@2026-12-09T13:00:00Z', solucion: 'no_es_payout' as const, datos: {}, motivo: '' },
    ];
    expect(aplicarDecisionesALosPayouts([pago('A', false), pago('B', true), pago('C', true)], decisiones)
      .map((p) => [p.cuenta, p.confirmado])).toEqual([['A', true], ['C', false]]);
  });
});
