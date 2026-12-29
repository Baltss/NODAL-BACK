import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { migrar } from '../../DataBase/migrar';
import { COOKIE_DE_SESION } from '../../Middlewares/sesion';
import { insertarEventos } from '../../Models/Ninja/MD_TB_NinjaEventos';
import { insertarSesion } from '../../Models/Usuarios/MD_TB_Usuarios';
import { trade } from '../../pruebas/ninja';
import { hashSecreto } from '../../Security/secretos';

// Necesita una base de prueba vacía: TEST_DATABASE_URL (el servidor la usa como DATABASE_URL).
const url = process.env.TEST_DATABASE_URL;
if (url) process.env.DATABASE_URL = url;
const { db } = await import('../../DataBase/db');
const { app } = await import('../../app');

const U = '11111111-1111-1111-1111-111111111111';
const PC = '22222222-2222-2222-2222-222222222222';
const PC_ALANIS = '33333333-3333-3333-3333-333333333333';
const [BROKER, P1, P2, P3] = ['2234971', 'LFE05096653910126', 'LFE05096653910127', 'LFF05098109210031'];

describe.skipIf(!url)('Operaciones por HTTP', () => {
  let base = '';
  let server: ReturnType<typeof app.listen>;
  const pedir = async (ruta: string, body?: unknown) => {
    const r = await fetch(`${base}/api/operaciones${ruta}`, { method: body ? 'POST' : 'GET', headers: { 'Content-Type': 'application/json', cookie: `${COOKIE_DE_SESION}=prueba` }, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, ...await r.json() };
  };
  const ver = (periodo = '2026-12') => pedir(`?periodo=${periodo}`);
  const cambiar = (cambio: object, v: object = {}) => pedir('/cambios', { cambio, motivo: 'prueba', confirmados: [], aplicar: true, ...v });
  const conciliar = (v: object) => ({ tipo: 'conciliar', brokers: [], props: [], cuentas: [], resultadoCentavos: null, reparto: null, reemplaza: null, ...v });

  beforeAll(async () => {
    await db().query('drop schema public cascade; create schema public;');
    await migrar(db());
    await db().query(`insert into usuarios (id, email, nombre, rol, estado) values ('${U}', 't@x', 'T', 'trader', 'activo')`);
    await insertarSesion(db(), hashSecreto('prueba'), U, '2100-01-01');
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

  it('un grupo se ve desde que abre: el broker cubre a sus props, con el número de orden de cada una', async () => {
    const abre = (pc: string, cuenta: string, direccion: 'Long' | 'Short', saldo: number, orden: string) => trade(pc, cuenta, '2026-12-23', '15:00', direccion, saldo, saldo + 100)
      .map((e) => e.tipo === 'execution' ? { ...e, payload: { ...e.payload, orderId: orden } } : e);
    const [broker, p1, p2] = [abre(PC, BROKER, 'Long', 10_200, '22081685058'), abre(PC, P1, 'Short', 49_000, '741804390339'), abre(PC_ALANIS, P2, 'Short', 49_000, '741804320339')];
    await insertarEventos(db(), [...broker.slice(0, 3), ...p1.slice(0, 3), ...p2]); // P2 ya cerró
    const enTrade = await ver();
    expect(enTrade.enCurso).toMatchObject([{ cuentaBroker: BROKER, orden: '22081685058', direccion: 'Long',
      props: [{ cuenta: P1, orden: '741804390339', cerro: false }, { cuenta: P2, orden: '741804320339', cerro: true, identidad: { nombre: 'Alanis' } }] }]);
    const estadoDe = (r: { trades: { cuenta: string; estado: string }[] }) => r.trades.slice(0, 3).map((t) => [t.cuenta, t.estado]);
    expect(estadoDe(enTrade)).toEqual([[BROKER, 'abierto'], [P1, 'abierto'], [P2, 'espera_al_broker']]);
    // Cierra el broker: ya se sabe cuánto le toca a cada una, aunque P1 siga abierta. El grupo es el mismo.
    await insertarEventos(db(), broker.slice(3));
    const cerrado = await ver();
    expect(cerrado.enCurso).toEqual([]);
    expect(cerrado.conciliaciones[0]).toMatchObject({ clave: enTrade.enCurso[0].clave, resultadoCentavos: 10_000,
      reparto: [{ cuenta: P1, centavos: 5_000, sigueAbierta: true }, { cuenta: P2, centavos: 5_000, sigueAbierta: false }] });
  });
});
