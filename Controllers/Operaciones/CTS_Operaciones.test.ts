import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { migrar } from '../../DataBase/migrar';
import { insertarEventos, type NinjaEventoNuevo } from '../../Models/Ninja/MD_TB_NinjaEventos';

// Necesita una base de prueba vacía: TEST_DATABASE_URL (el servidor la usa como DATABASE_URL).
const url = process.env.TEST_DATABASE_URL;
if (url) process.env.DATABASE_URL = url;
const { db } = await import('../../DataBase/db');
const { app } = await import('../../app');

const U = '11111111-1111-1111-1111-111111111111';
const PC = '22222222-2222-2222-2222-222222222222';
const PC_ALANIS = '33333333-3333-3333-3333-333333333333';
const [BROKER, P1, P2, P3] = ['2234971', 'LFE05096653910126', 'LFE05096653910127', 'LFF05098109210031'];

let n = 0;
const evento = (pc: string, cuenta: string, tipo: NinjaEventoNuevo['tipo'], at: string, payload: Record<string, unknown>): NinjaEventoNuevo =>
  ({ conector_id: pc, event_id: `e${++n}`, tipo, cuenta, conexion: 'X', instrumento: tipo === 'balance' ? null : 'NQ 03-27', ocurrido_at: at, payload });
/** Un trade como lo manda el conector: saldo, entrada, posición, salida, plano y saldo final. */
const trade = (pc: string, cuenta: string, dia: string, hhmm: string, direccion: 'Long' | 'Short', antes: number, despues: number) => {
  const t = (s: number) => new Date(Date.parse(`${dia}T${hhmm}:00.000Z`) + s * 1000).toISOString();
  const ejecucion = (s: number, orderAction: string, marketPosition: string) => evento(pc, cuenta, 'execution', t(s), { executionId: `x${++n}`, orderAction, marketPosition, quantity: 1, price: 21000 });
  const saldo = (s: number, v: number) => evento(pc, cuenta, 'balance', t(s), { cashValue: v, netLiquidation: v, unrealizedProfitLoss: 0, realizedProfitLoss: 0 });
  return [saldo(-60, antes), ejecucion(0, direccion === 'Long' ? 'Buy' : 'SellShort', direccion), evento(pc, cuenta, 'position', t(1), { marketPosition: direccion, quantity: 1 }),
    ejecucion(300, direccion === 'Long' ? 'Sell' : 'BuyToCover', direccion === 'Long' ? 'Short' : 'Long'), evento(pc, cuenta, 'position', t(301), { marketPosition: 'Flat', quantity: 0 }), saldo(302, despues)];
};

describe.skipIf(!url)('Operaciones por HTTP', () => {
  let base = '';
  let server: ReturnType<typeof app.listen>;
  const pedir = async (ruta: string, body?: unknown, clave = 'secreta') => {
    const r = await fetch(`${base}/api/operaciones${ruta}`, { method: body ? 'POST' : 'GET', headers: { 'Content-Type': 'application/json', 'x-nodal-clave': clave }, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, ...await r.json() };
  };
  const ver = (periodo = '2026-12') => pedir(`?periodo=${periodo}`);
  const cambiar = (cambio: object, v: object = {}) => pedir('/cambios', { cambio, motivo: 'prueba', confirmados: [], aplicar: true, ...v });
  const conciliar = (v: object) => ({ tipo: 'conciliar', brokers: [], props: [], cuentas: [], resultadoCentavos: null, reparto: null, reemplaza: null, ...v });

  beforeAll(async () => {
    Object.assign(process.env, { TITULAR_SIN_LOGIN: 'T@x', CLAVE_SIN_LOGIN: 'secreta' });
    await db().query('drop schema public cascade; create schema public;');
    await migrar(db());
    await db().query(`insert into usuarios (id, email, nombre, rol) values ('${U}', 't@x', 'T', 'trader')`);
    await db().query(`insert into identidades (id, usuario_id, nombre) values ('${PC_ALANIS}', '${U}', 'Alanis')`);
    await db().query(`insert into conectores (id, usuario_id, identidad_id) values ('${PC}', '${U}', null), ('${PC_ALANIS}', '${U}', '${PC_ALANIS}')`);
    await insertarEventos(db(), [
      ...trade(PC, BROKER, '2026-12-21', '14:00', 'Short', 10_000, 10_300), ...trade(PC, P1, '2026-12-21', '14:00', 'Long', 50_000, 49_000), ...trade(PC_ALANIS, P2, '2026-12-21', '14:00', 'Long', 50_000, 49_000),
      ...trade(PC, BROKER, '2026-12-22', '15:00', 'Long', 10_300, 10_200), ...trade(PC_ALANIS, P3, '2026-12-22', '18:00', 'Short', 50_000, 50_500),
      ...trade(PC, BROKER, '2026-11-20', '15:00', 'Long', 9_900, 10_000),
    ]);
    server = app.listen(0);
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(async () => { server.close(); await db().end(); });

  it('sin la clave correcta no entra; sin configurar, tampoco', async () => {
    expect(await pedir('', undefined, 'otra')).toMatchObject({ status: 401, ok: false, code: 'SIN_ACCESO' });
    delete process.env.CLAVE_SIN_LOGIN;
    expect((await pedir('', undefined, '')).status).toBe(401);
    process.env.CLAVE_SIN_LOGIN = 'secreta';
  });

  it('devuelve las conciliaciones y el historial del mes, lo último arriba, con la identidad de cada cuenta', async () => {
    const r = await ver();
    expect(r).toMatchObject({ status: 200, ok: true, periodo: '2026-12', partidaAt: null, perdidas: [],
      resultadoCentavos: 20_000 }); // el conciliado (+300) y el que no tiene cobertura (-100)
    expect(r.periodos).toContain('2026-11');
    expect(r.conciliaciones).toHaveLength(1);
    expect(r.conciliaciones[0]).toMatchObject({ cuentaBroker: BROKER, resultadoCentavos: 30_000, saldoDespuesCentavos: 1_030_000, decision: null, repartoAMano: false,
      reparto: [{ cuenta: P1, centavos: 15_000, identidad: null, fase: 'Evaluation' }, { cuenta: P2, centavos: 15_000, identidad: { nombre: 'Alanis' } }] });
    expect(r.trades.map((t: { cuenta: string; estado: string }) => [t.cuenta, t.estado])).toEqual([
      [P3, 'props_sin_broker'], [BROKER, 'sin_cobertura'], [BROKER, 'conciliado'], [P1, 'conciliado'], [P2, 'conciliado']]);
    expect(r.trades[0].abiertoAt).toBe('2026-12-22T18:00:00.000Z');
    expect((await ver('2026-11')).trades).toHaveLength(1);
  });

  it('rechaza un pedido mal formado y un período inválido', async () => {
    expect(await cambiar({ tipo: 'conciliar', brokers: 'x' })).toMatchObject({ status: 422, code: 'PEDIDO_INVALIDO' });
    expect(await cambiar({ tipo: 'borrar_todo' })).toMatchObject({ status: 422, code: 'PEDIDO_INVALIDO' });
    expect(await ver('2026-13')).toMatchObject({ status: 422, code: 'PERIODO_INVALIDO' });
  });

  it('concilia a mano: revisa sin guardar, exige confirmar los avisos, guarda, y se puede deshacer', async () => {
    const { trades } = await ver();
    const cambio = conciliar({ brokers: [trades[1].id], props: [trades[0].id] });
    const revision = await cambiar(cambio, { aplicar: false });
    expect(revision).toMatchObject({ aplicado: false, bloqueos: [] });
    expect(revision.avisos).toHaveLength(1);
    expect((await cambiar(cambio)).aplicado).toBe(false);
    expect((await ver()).conciliaciones).toHaveLength(1);
    expect((await cambiar(cambio, { confirmados: revision.avisos.map((a: { codigo: string }) => a.codigo) })).aplicado).toBe(true);
    const r = await ver();
    expect(r.conciliaciones[0]).toMatchObject({ motivo: 'prueba', resultadoCentavos: -10_000, reparto: [{ cuenta: P3, centavos: -10_000 }] });

    // Modificarla: cambia la cuenta, y la decisión anterior queda anulada, no borrada.
    const otra = await cambiar(conciliar({ brokers: r.conciliaciones[0].brokers, cuentas: [P1], reemplaza: r.conciliaciones[0].decision }), { confirmados: ['QUEDAN_SUELTAS'] });
    expect(otra).toMatchObject({ aplicado: true });
    expect((await ver()).conciliaciones[0].cuentasSinTrade).toEqual([P1]);
    expect((await db().query('select count(*)::int total, count(anulada_at)::int anuladas from decisiones')).rows[0]).toEqual({ total: 2, anuladas: 1 });
    // Editar la que ya fue reemplazada avisa que cambió, en vez de pisarla. (Misma clave: sigue vigente la nueva.)
    expect((await cambiar({ tipo: 'deshacer', clave: r.conciliaciones[0].decision })).aplicado).toBe(true);
    expect((await ver()).conciliaciones).toHaveLength(1);
    expect((await cambiar({ tipo: 'deshacer', clave: r.conciliaciones[0].decision })).bloqueos[0].codigo).toBe('NO_EXISTE');
  });

  it('eliminar es lógico: queda en el historial y se restaura', async () => {
    const [c] = (await ver()).conciliaciones;
    const pedido = { tipo: 'eliminar', trades: [...c.brokers, ...c.props] };
    const { avisos } = await cambiar(pedido, { aplicar: false });
    expect((await cambiar(pedido, { confirmados: avisos.map((a: { codigo: string }) => a.codigo) })).aplicado).toBe(true);
    const r = await ver();
    expect(r.conciliaciones).toHaveLength(0);
    const eliminados = r.trades.filter((t: { estado: string }) => t.estado === 'eliminado');
    expect(eliminados).toHaveLength(3);
    expect((await cambiar({ tipo: 'deshacer', clave: eliminados[0].decision })).aplicado).toBe(true);
    expect((await ver()).conciliaciones).toHaveLength(1);
  });

  it('dos cambios a la vez sobre la misma prop: entra uno solo', async () => {
    const { trades } = await ver();
    const [prop, b1, b2] = [trades.find((t: { cuenta: string }) => t.cuenta === P3).id, ...trades.filter((t: { cuenta: string }) => t.cuenta === BROKER).map((t: { id: string }) => t.id)];
    const confirmados = [`LEJOS:${prop}`, 'QUEDAN_SUELTAS', `MISMA_DIRECCION:${prop}`];
    const [x, y] = await Promise.all([cambiar(conciliar({ brokers: [b1], props: [prop] }), { confirmados }), cambiar(conciliar({ brokers: [b2], props: [prop] }), { confirmados })]);
    expect([x.aplicado, y.aplicado].sort()).toEqual([false, true]);
    expect([...x.bloqueos, ...y.bloqueos].map((b: { codigo: string }) => b.codigo.split(':')[0])).toEqual(['EN_OTRA_MANUAL']);
  });
});
