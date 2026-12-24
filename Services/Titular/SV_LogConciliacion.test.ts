import { describe, expect, it } from 'vitest';
import type { Cobertura, TradeClasificado } from '../../Domain/Cobertura/emparejar-broker-y-props';
import { cambiosDeConciliacion, lineasDeConciliacion } from './SV_LogConciliacion';

const trade = (accountName: string, rol: 'broker' | 'prop', v: Partial<TradeClasificado> = {}) =>
  ({ accountName, rol, abiertoAt: '2026-12-24T14:17:02.320Z', planoAt: '2026-12-24T14:17:07.306Z', direccion: 'Long', quantity: 1,
    instrumentos: ['NQ MAR27'], estado: 'closed', ...v }) as TradeClasificado;

describe('lineasDeConciliacion', () => {
  it('una línea clara por trade: estado, horario, broker, resultado y props', () => {
    const lista = { broker: trade('2234971', 'broker'), copiador: [trade('2234971', 'broker')], estado: 'ready', resultadoBrokerEnCentavos: 69_926,
      props: [{ ...trade('LFE…096', 'prop'), resultadoBrokerRepartidoEnCentavos: 34_963 }, { ...trade('LFE…097', 'prop'), resultadoBrokerRepartidoEnCentavos: 34_963 }] } as unknown as Cobertura;
    const sola = { broker: trade('2234971', 'broker', { abiertoAt: '2026-12-24T15:00:00Z', planoAt: null }), copiador: [], estado: 'unmatched',
      resultadoBrokerEnCentavos: -1_074, props: [] } as unknown as Cobertura;
    const lineas = lineasDeConciliacion({ coberturas: [lista, sola], propsSinBroker: [[trade('LFE…098', 'prop')]], abiertos: [trade('2234971', 'broker', { estado: 'open' })] });
    expect(lineas.map((l) => l.texto)).toEqual([
      'CONCILIACION CONCILIADO | 24/12, 11:17:02 a 24/12, 11:17:07 | broker 2234971 Long 1 NQ MAR27 | resultado 699.26 | props LFE…096 349.63, LFE…097 349.63 | +1 orden(es) del copiador',
      'CONCILIACION SIN COBERTURA | 24/12, 12:00:00 a - | broker 2234971 Long 1 NQ MAR27 | resultado -10.74 | sin props',
      'CONCILIACION PROPS SIN BROKER | 24/12, 11:17:02 | Long 1 cuenta(s): LFE…098',
      'TRADE ABIERTO | desde 24/12, 11:17:02 | broker 2234971 | en curso',
    ]);
  });

  it('solo se vuelve a imprimir lo que cambió', () => {
    const a = { clave: 'cob:1', texto: 'CONCILIACION SIN COBERTURA' };
    const b = { clave: 'cob:2', texto: 'CONCILIACION CONCILIADO' };
    expect(cambiosDeConciliacion(new Map([['cob:1', a.texto], ['cob:2', 'CONCILIACION SIN COBERTURA']]), [a, b])).toEqual([b]);
  });
});
