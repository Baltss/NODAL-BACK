import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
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
const [B1, B2, PROP] = ['2234971', '2251100', 'LFE05096653910126'];

describe.skipIf(!url)('Broker por HTTP', () => {
  let base = '';
  let server: ReturnType<typeof app.listen>;
  const pedir = async (ruta: string, body?: unknown) => {
    const r = await fetch(`${base}/api/broker${ruta}`, { method: body ? 'POST' : 'GET', headers: { 'Content-Type': 'application/json', cookie: `${COOKIE_DE_SESION}=prueba` }, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, ...await r.json() };
  };
  const ver = (periodo = '2026-12') => pedir(`?periodo=${periodo}`);
  const cambiar = (...cambios: unknown[]) => pedir('/cambios', { cambios });
  const lectura = (cuenta: string, at: string, saldo: number, realizado = 0) => evento(PC, cuenta, 'balance', at, { cashValue: saldo, netLiquidation: saldo, unrealizedProfitLoss: 0, realizedProfitLoss: realizado });
  const filas = (r: { movimientos: { tipo: string; resultadoCentavos: number; saldoDespuesCentavos: number }[] }) => r.movimientos.map((m) => [m.tipo, m.resultadoCentavos, m.saldoDespuesCentavos]);

  beforeAll(async () => {
    await db().query('drop schema public cascade; create schema public;');
    await migrar(db());
    await db().query(`insert into usuarios (id, email, nombre, rol, estado) values ('${U}', 't@x', 'T', 'trader', 'activo')`);
    await insertarSesion(db(), hashSecreto('prueba'), U, '2100-01-01');
    await db().query(`insert into conectores (id, usuario_id) values ('${PC}', '${U}')`);
    await db().query(`insert into decisiones (usuario_id, solucion, clave, datos, motivo, autor_id) values ('${U}', 'confirmar_punto_de_partida', 'punto_de_partida', '{"at":"2026-11-01T03:00:00.000Z","arrastreHeredadoCentavos":0}', 'x', '${U}')`);
    // Un segundo broker que todavía no operó: solo aparece en el inventario.
    await insertarInventarios(db(), [{ conector_id: PC, event_id: 'i1', observado_at: '2026-12-10T12:00:00.000Z', cuentas: [{ accountName: B2, connectionName: 'Live', cashValue: 2_400 }] }]);
    await insertarEventos(db(), [
      ...trade(PC, B1, '2026-12-10', '14:00', 'Short', 10_000, 10_300), ...trade(PC, PROP, '2026-12-10', '14:00', 'Long', 50_000, 49_000),
      lectura(B1, '2026-12-10T16:00:00.000Z', 8_300), // retiro de 2.000
    ]);
    server = app.listen(0);
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(async () => { server.close(); await db().end(); });

  it('suma los brokers, detalla cada uno y muestra la evolución con lo que falta registrar', async () => {
    const r = await ver();
    expect(r).toMatchObject({ status: 200, saldoCentavos: 1_070_000, diferenciaCentavos: 0, resultadoTradesCentavos: 30_000, retirosCentavos: -200_000, depositosCentavos: 0,
      cuentas: [{ cuenta: B1, saldoCentavos: 830_000, confirmada: false, operando: false }, { cuenta: B2, saldoCentavos: 240_000 }] });
    expect(filas(r)).toEqual([['retiro', -200_000, 830_000], ['trade', 30_000, 1_030_000]]);
    expect(r.movimientos[1]).toMatchObject({ detalle: 'Short 1 NQ 03-27', cuentasProp: 1, dinero: null });
    expect(r.pendientes).toMatchObject([{ at: '2026-12-10T16:00:00.000Z', dinero: { totalCentavos: -200_000, registradoCentavos: null, pendiente: true } }]);
    expect((await ver('2026-11')).movimientos).toEqual([]);
    expect((await ver('2026-11')).pendientes).toHaveLength(1);
  });

  it('registrado, sigue registrado aunque lleguen datos nuevos; y si sale más plata, pide solo la diferencia', async () => {
    const { clave } = (await ver()).pendientes[0].dinero;
    expect(await cambiar({ tipo: 'dinero', clave, dineroCentavos: -200_000 })).toMatchObject({ status: 200, ok: true });
    await insertarEventos(db(), [lectura(B1, '2026-12-11T16:00:00.000Z', 8_300)]);
    expect((await ver()).pendientes).toEqual([]);
    await insertarEventos(db(), [lectura(B1, '2026-12-11T18:00:00.000Z', 7_300)]);
    const r = await ver();
    expect(r.pendientes).toMatchObject([{ tipo: 'retiro', resultadoCentavos: -100_000 }]);
    expect(filas(r)).toEqual([['retiro', -100_000, 730_000], ['retiro', -200_000, 830_000], ['trade', 30_000, 1_030_000]]);
  });

  it('una parte puede ser de trades que no llegaron, y se puede deshacer', async () => {
    const { clave } = (await ver()).pendientes[0].dinero;
    await cambiar({ tipo: 'dinero', clave, dineroCentavos: -250_000 });
    expect(await ver()).toMatchObject({ pendientes: [], retirosCentavos: -250_000, resultadoTradesCentavos: 30_000 - 50_000, diferenciaCentavos: 0 });
    // Aunque todo haya sido trades, la fila se puede corregir.
    await cambiar({ tipo: 'dinero', clave, dineroCentavos: 0 });
    expect((await ver()).movimientos[0]).toMatchObject({ tipo: 'trade_no_informado', dinero: { clave, registradoCentavos: 0, pendiente: false } });
    await cambiar({ tipo: 'deshacer', clave });
    expect((await ver()).pendientes).toMatchObject([{ resultadoCentavos: -300_000 }]);
  });

  it('una cuenta numérica confirmada como prop sale del saldo del broker', async () => {
    await cambiar({ tipo: 'tipo_de_cuenta', cuenta: B2, es: 'prop' }, { tipo: 'tipo_de_cuenta', cuenta: B1, es: 'broker' });
    expect(await ver()).toMatchObject({ saldoCentavos: 730_000, cuentas: [{ cuenta: B1, confirmada: true }] });
  });

  it('avisa si el libro se aparta del saldo real, y no compara con un trade abierto', async () => {
    const id = `${B1}@2026-12-10T14:00:00.000Z`;
    await db().query(`insert into decisiones (usuario_id, solucion, clave, datos, motivo, autor_id) values ('${U}', 'eliminar', 'eliminado:${id}', $1, 'x', '${U}')`, [JSON.stringify({ trades: [id] })]);
    expect((await ver()).diferenciaCentavos).not.toBe(0);
    await insertarEventos(db(), trade(PC, B1, '2026-12-12', '15:00', 'Long', 7_300, 7_400).slice(0, 3));
    expect(await ver()).toMatchObject({ diferenciaCentavos: 0, cuentas: [{ operando: true }] });
  });

  it('un depósito acreditado en medio de un trade no cuenta como ganancia y se pide registrar', async () => {
    await db().query(`update decisiones set anulada_at = now() where solucion = 'eliminar'`);
    const antes = await ver();
    const [previo, entra, abre, sale, plano] = trade(PC, B1, '2026-12-16', '15:00', 'Long', 7_400, 7_500);
    await insertarEventos(db(), [...trade(PC, B1, '2026-12-12', '15:00', 'Long', 7_300, 7_400).slice(3), previo, entra, abre,
      lectura(B1, '2026-12-16T15:02:00.000Z', 9_400), sale, plano, lectura(B1, '2026-12-16T15:05:02.000Z', 9_500, 100)]);
    const r = await ver();
    const [cierre, deposito] = r.movimientos;
    expect(cierre).toMatchObject({ tipo: 'trade', resultadoCentavos: 10_000, saldoDespuesCentavos: 950_000 });
    expect(deposito).toMatchObject({ tipo: 'deposito', at: '2026-12-16T15:02:00.000Z', resultadoCentavos: 200_000, dinero: { pendiente: true } });
    expect(r).toMatchObject({ diferenciaCentavos: 0, saldoCentavos: 950_000 });
    expect(r.pendientes).toHaveLength(antes.pendientes.length + 1);
    await cambiar({ tipo: 'dinero', clave: deposito.dinero.clave, dineroCentavos: 200_000 });
    expect((await ver()).pendientes).toHaveLength(antes.pendientes.length);
  });

  it('rechaza lo mal formado', async () => {
    for (const malo of [{ tipo: 'dinero', clave: 'x', dineroCentavos: 1.5 }, { tipo: 'tipo_de_cuenta', cuenta: B1, es: 'otro' }, null]) expect((await cambiar(malo)).code).toBe('PEDIDO_INVALIDO');
    expect((await cambiar({ tipo: 'dinero', clave: 'dinero:X@y', dineroCentavos: 1 })).code).toBe('CAMBIO_INVALIDO');
  });
});
