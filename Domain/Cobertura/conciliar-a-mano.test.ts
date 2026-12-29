import { describe, expect, it } from 'vitest';
import type { Decision } from '../Decisiones/aplicar-decisiones';
import { idDeTrade } from '../Incidencias/claves';
import { conciliar } from './conciliar-a-mano';
import type { TradeClasificado } from './emparejar-broker-y-props';
import { revisarCambio, type Cambio } from './revisar-cambio';

const min = (m: number, s = 0) => new Date(Date.UTC(2026, 11, 23, 13, m, s)).toISOString();
const trade = (cuenta: string, m: number, v: Partial<TradeClasificado> = {}): TradeClasificado => {
  const broker = /^\d+$/.test(cuenta);
  return { accountName: cuenta, connectionName: 'X', cuentaId: cuenta, rol: broker ? 'broker' : 'prop', direccion: broker ? 'Long' : 'Short',
    abiertoAt: min(m), planoAt: min(m + 5), ultimoEventoAt: min(m + 5), asentadoAt: min(m + 5, 10), instrumentos: ['NQ MAR27'], quantity: 1, cantidadEjecuciones: 2,
    saldoInicial: 1000, saldoFinal: 1300, resultado: 300, minimoNetLiq: 1000, minimoNetLiqAt: null, eventoAperturaId: 1, estado: 'closed', orden: null, dineroEnMedio: null, ...v };
};
// 13:00 broker con L1, L2 y L3. 13:20 broker con L1 y L2. 13:40 broker solo (la PC de la identidad estaba apagada).
const [b1, l1, l2, l3] = [trade('2234971', 0), trade('L1', 0), trade('L2', 0), trade('L3', 0)];
const [b2, l1b, l2b] = [trade('2234971', 20, { resultado: -100 }), trade('L1', 20), trade('L2', 20)];
const b3 = trade('2234971', 40, { resultado: 200.01 });
const TODOS = [b1, l1, l2, l3, b2, l1b, l2b, b3];
const ids = (...ts: TradeClasificado[]) => ts.map(idDeTrade);

const cambioConciliar = (v: Partial<Extract<Cambio, { tipo: 'conciliar' }>>): Cambio =>
  ({ tipo: 'conciliar', brokers: [], props: [], cuentas: [], resultadoCentavos: null, reparto: null, reemplaza: null, ...v });
const vidas = new Map(['L1', 'L2', 'L3', 'L4', 'L9'].map((c) => [c, { estado: c === 'L9' ? 'quemada' : 'viva', desde: '2026-12-01T00:00:00Z', hasta: c === 'L9' ? min(10) : null }]));
const revisar = (cambio: Cambio, decisiones: Decision[] = [], v: Partial<Parameters<typeof revisarCambio>[0]> = {}) =>
  revisarCambio({ trades: TODOS, decisiones, cambio, motivo: 'prueba', periodosCerrados: new Set(), cuentasCon: () => vidas, ...v }, new Date('2026-12-24T00:00:00Z'));
/** Lo que haría el servicio: anular y agregar. */
const guardar = (cambio: Cambio, decisiones: Decision[] = []) => {
  const r = revisar(cambio, decisiones);
  expect(r.bloqueos).toEqual([]);
  return [...decisiones.filter((d) => !r.anular.includes(d.clave)), ...(r.decision ? [r.decision] : [])];
};
const codigos = (lista: readonly { codigo: string }[]) => lista.map((x) => x.codigo.split(':')[0]);
const vista = (decisiones: Decision[], trades = TODOS) => conciliar(trades, decisiones).coberturas.map((c) => [c.broker.abiertoAt.slice(11, 16), c.estado, c.resultadoBrokerEnCentavos, c.reparto.map((l) => `${l.cuenta}:${l.centavos}`).join(' ')]);

describe('conciliar', () => {
  it('sin decisiones empareja solo', () => {
    expect(vista([])).toEqual([['13:00', 'ready', 30_000, 'L1:10000 L2:10000 L3:10000'], ['13:20', 'ready', -10_000, 'L1:-5000 L2:-5000'], ['13:40', 'unmatched', 20_001, '']]);
  });

  it('asigna cuentas que Ninja no informó; el reparto suma exacto', () => {
    const d = guardar(cambioConciliar({ brokers: ids(b3), cuentas: ['L2', 'L1'] }));
    expect(vista(d)[2]).toEqual(['13:40', 'ready', 20_001, 'L1:10000 L2:10001']);
    expect(conciliar(TODOS, d).coberturas[2].reparto.reduce((t, l) => t + l.centavos, 0)).toBe(20_001);
  });

  it('une dos trades del broker en uno (Replikanto) y suma sus resultados', () => {
    const d = guardar(cambioConciliar({ brokers: ids(b3, b2), props: ids(l1b, l2b) }));
    expect(vista(d)).toEqual([['13:00', 'ready', 30_000, 'L1:10000 L2:10000 L3:10000'], ['13:20', 'ready', 10_001, 'L1:5000 L2:5001']]);
  });

  it('desconciliar deja el broker solo y las props sueltas; no se vuelven a emparejar solas', () => {
    const d = guardar(cambioConciliar({ brokers: ids(b2) }));
    const c = conciliar(TODOS, d);
    expect(vista(d)[1]).toEqual(['13:20', 'unmatched', -10_000, '']);
    expect(c.propsSinBroker.map((g) => g.map((t) => t.accountName))).toEqual([['L1', 'L2']]);
    // Y desde ahí se puede volver a conciliar sin deshacer nada primero.
    expect(vista(guardar(cambioConciliar({ brokers: ids(b2), props: ids(l1b) }), d))[1]).toEqual(['13:20', 'ready', -10_000, 'L1:-10000']);
  });

  it('una conciliación sobrevive a que llegue tarde una ejecución anterior (cambia la hora de apertura)', () => {
    const d = guardar(cambioConciliar({ brokers: ids(b3), cuentas: ['L1'] }));
    const corrido = TODOS.map((t) => t === b3 ? { ...b3, abiertoAt: min(39, 50) } : t);
    expect(vista(d, corrido)[2]).toEqual(['13:39', 'ready', 20_001, 'L1:20001']);
  });

  it('si el trade del broker desaparece, la decisión se informa como perdida; no se aplica a otro', () => {
    const d = guardar(cambioConciliar({ brokers: ids(b3), cuentas: ['L1'] }));
    const c = conciliar(TODOS.filter((t) => t !== b3), d);
    expect(c.perdidas.map((x) => x.clave)).toEqual([d[0].clave]);
    expect(c.coberturas).toHaveLength(2);
  });

  it('eliminar saca los trades de todo y deshacerlo los devuelve', () => {
    const d = guardar({ tipo: 'eliminar', trades: ids(b2, l1b, l2b) });
    expect(vista(d).map((v) => v[0])).toEqual(['13:00', '13:40']);
    expect(conciliar(TODOS, d)).toMatchObject({ propsSinBroker: [], abiertos: [] });
    expect(guardar({ tipo: 'deshacer', clave: d[0].clave }, d)).toEqual([]);
  });

  it('eliminar una conciliación a mano y restaurarla la devuelve como estaba', () => {
    const aMano = guardar(cambioConciliar({ brokers: ids(b3), cuentas: ['L1'] }));
    const d = guardar({ tipo: 'eliminar', trades: ids(b3) }, aMano);
    expect(vista(d)).toHaveLength(2);
    expect(vista(guardar({ tipo: 'deshacer', clave: d.at(-1)!.clave }, d))[2]).toEqual(['13:40', 'ready', 20_001, 'L1:20001']);
  });

  it('cerrar a mano un trade trabado lo hace conciliable; si Ninja informa el cierre, vale el de Ninja', () => {
    const trabado = { ...b3, estado: 'open' as const, resultado: null, planoAt: null, saldoFinal: null };
    const trades = [...TODOS.filter((t) => t !== b3), trabado];
    const r = revisar({ tipo: 'cerrar', trade: idDeTrade(b3), resultadoCentavos: -5_000 }, [], { trades });
    expect(r.bloqueos).toEqual([]);
    expect(vista([r.decision!], trades)[2]).toEqual(['13:40', 'unmatched', -5_000, '']);
    expect(conciliar(trades, [r.decision!]).trades.at(-1)).toMatchObject({ estado: 'closed', saldoFinal: 950 });
    expect(vista([r.decision!])[2][2]).toBe(20_001);
  });
});

describe('revisarCambio: lo que bloquea', () => {
  const bloqueos = (cambio: Cambio, d: Decision[] = [], v = {}) => codigos(revisar(cambio, d, v).bloqueos);

  it('un trade que ya está en otra conciliación hecha a mano no se puede tomar', () => {
    const d = guardar(cambioConciliar({ brokers: ids(b1), props: ids(l1) }));
    expect(bloqueos(cambioConciliar({ brokers: ids(b2), props: ids(l1, l2b) }), d)).toEqual(['EN_OTRA_MANUAL']);
    expect(bloqueos(cambioConciliar({ brokers: ids(b2, b1), props: ids(l2b) }), d)).toEqual(['EN_OTRA_MANUAL']);
  });
  it('una cuenta con trade informado a esa hora se elige por su trade, no por su nombre', () => {
    expect(bloqueos(cambioConciliar({ brokers: ids(b1), props: ids(l1), cuentas: ['L2'] }))).toEqual(['TIENE_TRADE']);
  });
  it('sin broker, sin motivo, cuentas ajenas, dos cuentas broker, trades abiertos o eliminados', () => {
    expect(bloqueos(cambioConciliar({ props: ids(l1) }))).toEqual(['SIN_BROKER']);
    expect(bloqueos(cambioConciliar({ brokers: ids(b3), cuentas: ['L1'] }), [], { motivo: ' ' })).toEqual(['SIN_MOTIVO']);
    expect(bloqueos(cambioConciliar({ brokers: ids(b3), cuentas: ['AJENA'] }))).toEqual(['CUENTA_DESCONOCIDA']);
    const otro = trade('9999', 40);
    expect(bloqueos(cambioConciliar({ brokers: ids(b3, otro) }), [], { trades: [...TODOS, otro] })).toEqual(['VARIOS_BROKERS']);
    const abierto = trade('L4', 40, { estado: 'open', resultado: null });
    expect(bloqueos(cambioConciliar({ brokers: ids(b3), props: ids(abierto) }), [], { trades: [...TODOS, abierto] })).toEqual(['ABIERTO']);
    expect(bloqueos(cambioConciliar({ brokers: ids(b3), props: ids(l1b) }), guardar({ tipo: 'eliminar', trades: ids(l1b) }))).toEqual(['ELIMINADO']);
    expect(bloqueos(cambioConciliar({ brokers: ids(l1) }))).toContain('ROL');
  });
  it('el reparto a mano tiene que sumar el resultado', () => {
    const reparto = (a: number, b: number) => cambioConciliar({ brokers: ids(b2), props: ids(l1b, l2b), reparto: [{ cuenta: 'L1', centavos: a }, { cuenta: 'L2', centavos: b }] });
    expect(revisar(reparto(-3_000, -6_000)).bloqueos).toEqual([{ codigo: 'REPARTO_NO_SUMA', mensaje: 'El reparto suma US$ -90,00 y el resultado es US$ -100,00: sobran US$ 10,00.' }]);
    expect(vista(guardar(reparto(-3_000, -7_000)))[1][3]).toBe('L1:-3000 L2:-7000');
  });
  it('un trade en curso no se cierra a mano, y guardar lo mismo no hace nada', () => {
    const vivo = trade('2234971', 50, { estado: 'open', resultado: null, ultimoEventoAt: '2026-12-23T23:30:00Z' });
    expect(bloqueos({ tipo: 'cerrar', trade: idDeTrade(vivo), resultadoCentavos: 0 }, [], { trades: [vivo] })).toEqual(['EN_CURSO']);
    expect(bloqueos(cambioConciliar({ brokers: ids(b1), props: ids(l1, l2, l3) }))).toEqual(['SIN_CAMBIOS']);
  });
  it('un mes cerrado no se toca', () => {
    expect(bloqueos({ tipo: 'eliminar', trades: ids(b3) }, [], { periodosCerrados: new Set(['2026-12']) })).toEqual(['PERIODO_CERRADO']);
  });
  it('no deja reabrir un trade que ya se usó en una conciliación a mano', () => {
    const trades = [{ ...b3, estado: 'open' as const, resultado: null, planoAt: null }];
    const cierre = revisar({ tipo: 'cerrar', trade: idDeTrade(b3), resultadoCentavos: 100 }, [], { trades }).decision!;
    const conc = revisar(cambioConciliar({ brokers: ids(b3), cuentas: ['L1'] }), [cierre], { trades }).decision!;
    expect(bloqueos({ tipo: 'deshacer', clave: cierre.clave }, [cierre, conc], { trades })).toEqual(['EN_CONCILIACION']);
  });
});

describe('revisarCambio: lo que pide confirmar', () => {
  it('sacarle una prop a otro trade avisa qué le pasa a ese trade, y lo muestra', () => {
    const r = revisar(cambioConciliar({ brokers: ids(b3), props: ids(l3) }));
    expect(r.bloqueos).toEqual([]);
    expect(codigos(r.avisos)).toEqual(['LEJOS', 'CAMBIA_OTRA']);
    expect(r.avisos[1].mensaje).toBe('El trade del broker del 23/12 10:00 (US$ 300,00) pierde L3 y se reparte entre L1, L2.');
    expect(r.efectos.map((e) => [e.propio, e.antes?.reparto.length, e.despues?.reparto.length])).toEqual([[true, 0, 1], [false, 3, 2]]);
  });
  it('absorber un broker ya conciliado avisa que esa conciliación se deshace y qué cuentas quedan sueltas', () => {
    const r = revisar(cambioConciliar({ brokers: ids(b1, b2), props: ids(l1, l2, l3) }));
    expect(codigos(r.avisos)).toEqual(['LEJOS', 'CAMBIA_OTRA', 'QUEDAN_SUELTAS']);
  });
  it('misma dirección, otro contrato, cuenta ya cerrada y resultado distinto al de Ninja', () => {
    const raro = trade('L4', 40, { direccion: 'Long', instrumentos: ['ES MAR27'] });
    const r = revisar(cambioConciliar({ brokers: ids(b3), props: ids(raro), cuentas: ['L9'], resultadoCentavos: 25_000 }), [], { trades: [...TODOS, raro] });
    expect(codigos(r.avisos)).toEqual(['MISMA_DIRECCION', 'OTRO_INSTRUMENTO', 'YA_CERRADA', 'RESULTADO_DISTINTO']);
  });
  it('eliminar avisa que el saldo se aparta y si una cuenta cambia de estado', () => {
    const r = revisar({ tipo: 'eliminar', trades: ids(b2, l1b, l2b) }, [], {
      cuentasCon: (c) => new Map([['L1', { estado: c.eliminados.size ? 'viva' : 'quemada', desde: '', hasta: null }]]) });
    expect(r.avisos.map((a) => a.mensaje)).toEqual(['Si este trade ocurrió de verdad, el saldo de NODAL se va a apartar US$ 100,00 del saldo real del broker.', 'L1 pasa de quemada a viva.']);
  });
});
