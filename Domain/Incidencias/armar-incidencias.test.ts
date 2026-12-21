import { describe, expect, it } from 'vitest';
import type { Cobertura, TradeClasificado } from '../Cobertura/emparejar-broker-y-props';
import { armarIncidencias, type DatosDeIncidencias } from './armar-incidencias';

const vacio: DatosDeIncidencias = { coberturas: [], propsSinBroker: [], dinero: [], cuentas: [], payouts: [], abiertos: [], cuentasNumericas: [], partidaAt: '2026-12-01T03:00:00Z', cuentasSinPrecio: [] };
const broker = { accountName: '2234971', abiertoAt: '2026-12-18T15:47:36Z', planoAt: '2026-12-18T15:59:46Z', ultimoEventoAt: '2026-12-18T15:59:46Z' } as TradeClasificado;
const sinCobertura = { broker, copiador: [], estado: 'unmatched', resultadoBrokerEnCentavos: 69_926, props: [], repartidoEnCentavos: 0, diferenciaRedondeoEnCentavos: 69_926 } as Cobertura;

describe('armarIncidencias', () => {
  it('un trade sin cobertura queda abierto 24 h y después se resuelve solo como sin cobertura', () => {
    const antes = armarIncidencias({ ...vacio, coberturas: [sinCobertura] }, new Date('2026-12-19T10:00:00Z'));
    expect(antes).toMatchObject([{ codigo: 'sin_cobertura', estado: 'abierta', soluciones: ['asignar_cuentas_prop', 'confirmar_sin_cobertura'] }]);
    const despues = armarIncidencias({ ...vacio, coberturas: [sinCobertura] }, new Date('2026-12-19T16:00:00Z'));
    expect(despues).toMatchObject([{ codigo: 'sin_cobertura', estado: 'resuelta_sola' }]);
  });

  it('un payout que cumple la regla se propone; si no la cumple, se informa como bajada sin explicar', () => {
    const incidencias = armarIncidencias({ ...vacio, payouts: [
      { cuenta: 'LFF05096533610024', at: '2026-12-09T13:00:00Z', montoCentavos: 200_000, diasGanadores: 5, cumpleRegla: true },
      { cuenta: 'LFF05096533610021', at: '2026-12-10T13:00:00Z', montoCentavos: 200_000, diasGanadores: 3, cumpleRegla: false },
    ] });
    expect(incidencias.map((i) => i.codigo)).toEqual(['payout', 'bajada_sin_explicar']);
    expect(incidencias.every((i) => i.estado === 'abierta' && i.soluciones.length > 0)).toBe(true);
  });

  it('un retiro detectado pide confirmación o reclasificarlo como trade no informado', () => {
    const [retiro] = armarIncidencias({ ...vacio, dinero: [
      { cuenta: '2234971', desde: '2026-12-17T15:56:00Z', hasta: '2026-12-17T18:03:22Z', efectivoCentavos: -203_000, tradeNoInformadoCentavos: 0, tipo: 'retiro' },
    ] });
    expect(retiro).toMatchObject({ codigo: 'retiro', soluciones: ['confirmar_movimiento', 'es_un_trade_no_informado'] });
    expect(retiro.mensaje).toContain('2.030,00');
  });

  it('un trade abierto solo es incidencia si pasó más de una hora sin novedades', () => {
    const abierto = { ...broker, estado: 'open', ultimoEventoAt: '2026-12-18T15:30:00Z' } as TradeClasificado;
    expect(armarIncidencias({ ...vacio, abiertos: [abierto] }, new Date('2026-12-18T16:00:00Z'))).toEqual([]);
    expect(armarIncidencias({ ...vacio, abiertos: [abierto] }, new Date('2026-12-18T17:00:00Z')).map((i) => i.codigo)).toEqual(['trade_abierto']);
  });

  it('sin punto de partida solo pide hacerlo: los hechos de Ninja no generan incidencias', () => {
    const r = armarIncidencias({ ...vacio, partidaAt: null, coberturas: [sinCobertura], cuentasNumericas: ['2234971'] }, new Date('2026-12-18T16:00:00Z'));
    expect(r.map((i) => i.codigo)).toEqual(['sin_punto_de_partida', 'cuenta_numerica']);
  });

  it('un hecho anterior al punto de partida se ignora; una cuenta sin precio pide cargarlo', () => {
    const r = armarIncidencias({ ...vacio, partidaAt: '2026-12-18T16:00:00Z', coberturas: [sinCobertura],
      cuentasSinPrecio: [{ cuenta: 'LFE1', primeraVezAt: '2026-12-19T10:00:00Z' }] }, new Date('2026-12-19T11:00:00Z'));
    expect(r).toMatchObject([{ codigo: 'precio_pendiente', clave: 'precio:LFE1', soluciones: ['cargar_precio'] }]);
  });
});
