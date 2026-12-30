import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { diaDe } from '../../Domain/Periodos/periodo';
import { migrar } from '../../DataBase/migrar';
import { COOKIE_DE_SESION } from '../../Middlewares/sesion';
import { insertarEventos } from '../../Models/Ninja/MD_TB_NinjaEventos';
import { insertarInventarios } from '../../Models/Ninja/MD_TB_NinjaInventarios';
import { insertarSesion } from '../../Models/Usuarios/MD_TB_Usuarios';
import { evento, trade } from '../../pruebas/ninja';
import { hashSecreto } from '../../Security/secretos';

// Necesita una base de prueba vacía: TEST_DATABASE_URL (el servidor la usa como DATABASE_URL).
const url = process.env.TEST_DATABASE_URL;
if (url) process.env.DATABASE_URL = url;
const { db } = await import('../../DataBase/db');
const { app } = await import('../../app');

const [U, PC] = ['11111111-1111-1111-1111-111111111111', '22222222-2222-2222-2222-222222222222'];
const [BROKER, NUEVA, VIEJA, FUNDED] = ['2234971', 'LFE05096653910126', 'LFE05096653910050', 'LFF05096653910031'];

describe.skipIf(!url)('Cuentas prop por HTTP', () => {
  let base = '';
  let server: ReturnType<typeof app.listen>;
  const pedir = async (ruta: string, body?: unknown) => {
    const r = await fetch(`${base}/api/cuentas${ruta}`, { method: body ? 'POST' : 'GET', headers: { 'Content-Type': 'application/json', cookie: `${COOKIE_DE_SESION}=prueba` }, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, ...await r.json() };
  };
  const cambiar = (...cambios: object[]) => pedir('/cambios', { cambios });
  const ver = async (numero: string) => (await pedir('')).cuentas.find((c: { cuenta: string }) => c.cuenta === numero);
  const inventario = (at: string, saldos: Record<string, number>) => ({ conector_id: PC, event_id: at, observado_at: at, cuentas: Object.entries(saldos).map(([accountName, cashValue]) => ({ accountName, connectionName: 'Lucid', cashValue })) });

  beforeAll(async () => {
    await db().query('drop schema public cascade; create schema public;');
    await migrar(db());
    await db().query(`insert into usuarios (id, email, nombre, rol, estado) values ('${U}', 't@x', 'T', 'trader', 'activo')`);
    await insertarSesion(db(), hashSecreto('prueba'), U, '2100-01-01');
    await db().query(`insert into conectores (id, usuario_id) values ('${PC}', '${U}')`);
    await db().query(`insert into decisiones (usuario_id, solucion, clave, datos, motivo, autor_id) values ('${U}', 'confirmar_punto_de_partida', 'punto_de_partida', '{"at":"2026-12-01T03:00:00.000Z","arrastreHeredadoCentavos":0}', 'x', '${U}')`);
    await insertarInventarios(db(), [
      inventario('2026-11-30T12:00:00.000Z', { [VIEJA]: 50_900, [FUNDED]: 50_000 }),
      inventario('2026-12-10T12:00:00.000Z', { [VIEJA]: 50_900, [FUNDED]: 0, [NUEVA]: 50_000 }), // 0: lectura al reconectar
      inventario('2026-12-26T12:00:00.000Z', { [VIEJA]: 50_900, [FUNDED]: 51_000, [NUEVA]: 49_000 }),
    ]);
    const dias = ['2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04', '2026-12-07'];
    await insertarEventos(db(), [
      ...trade(PC, BROKER, '2026-12-10', '14:00', 'Short', 10_000, 10_300), ...trade(PC, NUEVA, '2026-12-10', '14:00', 'Long', 50_000, 49_000),
      ...dias.flatMap((d, i) => trade(PC, FUNDED, d, '15:00', 'Long', 50_000 + i * 600, 50_600 + i * 600)),
      evento(PC, FUNDED, 'balance', '2026-12-08T15:00:00.000Z', { cashValue: 51_000, netLiquidation: 51_000, unrealizedProfitLoss: 0, realizedProfitLoss: 0 }),
    ]);
    server = app.listen(0);
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(async () => { server.close(); await db().end(); });

  it('muestra cada cuenta con su piso, su arrastre y lo que falta', async () => {
    const r = await pedir('');
    expect(r).toMatchObject({ status: 200, partidaAt: '2026-12-01T03:00:00.000Z' });
    expect(await ver(NUEVA)).toMatchObject({ empresa: 'Lucid', plan: 'Flex', fase: 'Evaluation', tamanoCentavos: 5_000_000, estado: 'viva', saldoCentavos: 4_900_000, pisoCentavos: 4_800_000,
      faltaConfirmar: null, diasOperados: 1, llevaPrecio: true, faltaPrecio: true, precio: null, arrastreCentavos: 30_000,
      movimientos: [{ tipo: 'trade', detalle: 'Long 1 NQ 03-27', resultadoCentavos: -100_000, arrastreCentavos: 30_000, saldoCentavos: 4_900_000 }] });
    expect(await ver(VIEJA)).toMatchObject({ faltaConfirmar: 'piso', pisoCentavos: 4_890_000, llevaPrecio: false, diasOperados: null });
    expect(r.payouts).toMatchObject([{ cuenta: FUNDED, salioCentavos: 200_000, estado: 'pendiente', recibidoCentavos: null }]);
  });

  it('carga el precio, lo corrige y lo suma al arrastre', async () => {
    expect(await cambiar({ tipo: 'precio', cuenta: NUEVA, centavos: 10_000, billetera: 'personal' })).toMatchObject({ status: 200, ok: true });
    await cambiar({ tipo: 'precio', cuenta: NUEVA, centavos: 13_415, billetera: null });
    expect(await ver(NUEVA)).toMatchObject({ faltaPrecio: false, precio: { centavos: 13_415, billetera: null }, arrastreCentavos: 30_000 - 13_415 });
    expect((await db().query(`select count(*)::int n from decisiones where clave = 'precio:${NUEVA}' and anulada_at is null`)).rows[0].n).toBe(1);
  });

  it('registra el payout con lo recibido y se puede deshacer', async () => {
    const { clave } = (await pedir('')).payouts[0];
    expect(await cambiar({ tipo: 'payout', clave, recibidoCentavos: 178_842, dia: diaDe(new Date()) })).toMatchObject({ ok: true });
    expect((await pedir('')).payouts[0]).toMatchObject({ estado: 'registrado', recibidoCentavos: 178_842 });
    expect((await ver(FUNDED)).movimientos[0]).toMatchObject({ tipo: 'payout', resultadoCentavos: -200_000, arrastreCentavos: 178_842 });
    await cambiar({ tipo: 'deshacer', clave });
    expect((await pedir('')).payouts[0].estado).toBe('pendiente');
  });

  it('confirmar el piso deja la cuenta calculada; marcarla quemada la cierra', async () => {
    await cambiar({ tipo: 'piso', cuenta: VIEJA, centavos: 4_950_000 });
    expect(await ver(VIEJA)).toMatchObject({ faltaConfirmar: null, pisoCentavos: 4_950_000 });
    await cambiar({ tipo: 'quemada', cuenta: VIEJA });
    const quemada = await ver(VIEJA);
    expect(quemada).toMatchObject({ estado: 'quemada', quemadaAMano: `quema:${VIEJA}` });
    await cambiar({ tipo: 'deshacer', clave: quemada.quemadaAMano });
    expect((await ver(VIEJA)).estado).toBe('viva');
  });

  it('un payout a mano y el pase a Live dan lo mismo en cualquier orden, y se deshacen', async () => {
    const dia = diaDe(new Date());
    const payout = { tipo: 'payout_manual', cuenta: FUNDED, recibidoCentavos: 450_000, billetera: null, dia };
    const live = { tipo: 'paso_a_live', cuenta: FUNDED };
    const cierres: unknown[] = [];
    for (const orden of [[payout, live], [live, payout]]) {
      for (const cambio of orden) expect(await cambiar(cambio)).toMatchObject({ ok: true });
      const cuenta = await ver(FUNDED);
      expect(cuenta).toMatchObject({ estado: 'paso_a_live', pasoALive: `live:${FUNDED}` });
      cierres.push(cuenta.arrastreCentavos);
      const manual = (await pedir('')).payouts.find((p: { salioCentavos: number | null }) => p.salioCentavos === null);
      expect(manual).toMatchObject({ cuenta: FUNDED, estado: 'registrado', recibidoCentavos: 450_000 });
      for (const clave of [manual.clave, cuenta.pasoALive]) expect(await cambiar({ tipo: 'deshacer', clave })).toMatchObject({ ok: true });
      expect((await ver(FUNDED)).estado).toBe('viva');
    }
    expect(cierres[0]).toBe(cierres[1]);
    expect(await cambiar({ ...payout, cuenta: NUEVA })).toMatchObject({ status: 422 });
    expect(await cambiar({ ...live, cuenta: NUEVA })).toMatchObject({ status: 422 });
  });

  it('si uno no se puede, no guarda ninguno; y rechaza lo mal formado', async () => {
    expect(await cambiar({ tipo: 'precio', cuenta: NUEVA, centavos: 1, billetera: 'personal' }, { tipo: 'precio', cuenta: VIEJA, centavos: 1, billetera: 'personal' })).toMatchObject({ status: 422, code: 'CAMBIO_INVALIDO' });
    expect((await ver(NUEVA)).precio.centavos).toBe(13_415);
    for (const malo of [{ tipo: 'precio', cuenta: NUEVA, centavos: '1', billetera: 'personal' }, { tipo: 'borrar' }, null]) expect((await cambiar(malo as object)).code).toBe('PEDIDO_INVALIDO');
    expect((await pedir('/cambios', { cambios: [] })).code).toBe('PEDIDO_INVALIDO');
  });
});
