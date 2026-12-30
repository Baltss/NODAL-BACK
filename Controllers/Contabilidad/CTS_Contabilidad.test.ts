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

const [U, OTRO, PC] = ['11111111-1111-1111-1111-111111111111', '33333333-3333-3333-3333-333333333333', '22222222-2222-2222-2222-222222222222'];
const [BROKER, QUIETO, PROP] = ['2234971', '2251100', 'LFE05096653910126'];

describe.skipIf(!url)('Contabilidad e Inicio por HTTP', () => {
  let base = '';
  let server: ReturnType<typeof app.listen>;
  const pedir = async (ruta: string, body?: unknown, sesion = 'prueba') => {
    const r = await fetch(`${base}/api${ruta}`, { method: body ? 'POST' : 'GET', headers: { 'Content-Type': 'application/json', cookie: `${COOKIE_DE_SESION}=${sesion}` }, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, ...await r.json() };
  };
  const ver = (periodo = '2026-12') => pedir(`/contabilidad?periodo=${periodo}`);
  const cambiar = (cambio: unknown, sesion?: string) => pedir('/contabilidad/cambios', { cambios: [cambio] }, sesion);
  const cierra = ({ plata: p }: { plata: Record<string, number> }) => p.inicial + p.trades + p.payouts + p.compras + p.aportes + p.retiros + p.comisiones + p.ajustes + p.sinAsignar === p.final;
  const billetera = async (nombre: string) => (await ver()).billeteras.find((b: { nombre: string }) => b.nombre === nombre);

  beforeAll(async () => {
    await db().query('drop schema public cascade; create schema public;');
    await migrar(db());
    for (const [id, sesion, bps] of [[U, 'prueba', 4000], [OTRO, 'ajena', null]] as const) {
      await db().query(`insert into usuarios (id, email, nombre, rol, estado) values ($1, $2, 'T', 'trader', 'activo')`, [id, `${sesion}@x`]);
      if (bps) await db().query(`insert into acuerdos (usuario_id, desde, trader_bps) values ($1, '2020-01', $2)`, [id, 10_000 - bps]);
      await insertarSesion(db(), hashSecreto(sesion), id, '2100-01-01');
      await db().query(`insert into decisiones (usuario_id, solucion, clave, datos, motivo, autor_id) values ($1, 'confirmar_punto_de_partida', 'punto_de_partida', '{"at":"2026-12-01T03:00:00.000Z","arrastreHeredadoCentavos":0}', 'x', $1)`, [id]);
    }
    await db().query(`insert into conectores (id, usuario_id, version, ultima_senal_at) values ('${PC}', '${U}', '0.19', now())`);
    const inventario = (id: string, at: string, cuentas: [string, number][]) => ({ conector_id: PC, event_id: id, observado_at: at, cuentas: cuentas.map(([accountName, v]) => ({ accountName, connectionName: 'X', cashValue: v, netLiquidation: v })) });
    await insertarInventarios(db(), [inventario('i1', '2026-12-10T12:00:00.000Z', [[QUIETO, 2_400], [PROP, 50_000]])]);
    await insertarEventos(db(), [
      // La prop se quema (48.000) y el broker gana 1.000.
      ...trade(PC, BROKER, '2026-12-10', '14:00', 'Short', 10_000, 11_000), ...trade(PC, PROP, '2026-12-10', '14:00', 'Long', 50_000, 47_900),
      evento(PC, BROKER, 'balance', '2026-12-11T16:00:00.000Z', { cashValue: 15_977, netLiquidation: 15_977, unrealizedProfitLoss: 0, realizedProfitLoss: 0 }), // depósito de 4.977
    ]);
    server = app.listen(0);
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(async () => { server.close(); await db().end(); });

  it('sin billeteras cargadas ya cierra, y dice qué falta', async () => {
    const r = await ver();
    expect(r).toMatchObject({ status: 200, billeteras: [], porAsignar: [], ganancia: { realizadaCentavos: 100_000, comisionCentavos: 40_000, comisionEtiqueta: '40%', traderCentavos: 60_000, cuentasSinPrecio: 1, sinCuentasPropCentavos: 0 },
      plata: { inicial: 1_240_000, trades: 100_000, sinAsignar: 497_700, final: 1_837_700 } });
    expect(r.ganancia.eventos).toMatchObject([{ cuenta: PROP, tipo: 'quema', centavos: 100_000 }]);
    expect(cierra(r)).toBe(true);
    expect(await pedir('/inicio')).toMatchObject({ status: 200, brokerCentavos: 1_837_700, billeterasCentavos: 0, gananciaCentavos: 100_000, cuentasVivas: 0, conectores: [{ identidad: null, enLinea: true, desactualizado: false }],
      pendientes: expect.arrayContaining([{ codigo: 'deposito', cantidad: 1 }, { codigo: 'precio_pendiente', cantidad: 1 }, { codigo: 'cuenta_numerica', cantidad: 1 }]) });
  });

  it('compra y depósito sin billetera quedan por asignar; al asignarlos, la plata sale de ahí', async () => {
    await cambiar({ tipo: 'crear', nombre: 'Bybit', saldoCentavos: 100_000 });
    const { clave } = (await pedir('/broker?periodo=2026-12')).pendientes[0].dinero;
    expect(await pedir('/broker/cambios', { cambios: [{ tipo: 'dinero', clave, dineroCentavos: 497_700, comisionCentavos: 2_300, billetera: (await billetera('Bybit')).id }] })).toMatchObject({ status: 200 });
    expect(await pedir('/cuentas/cambios', { cambios: [{ tipo: 'precio', cuenta: PROP, centavos: 13_415, billetera: null }] })).toMatchObject({ status: 200 });
    let r = await ver();
    expect(r.porAsignar).toMatchObject([{ clave: `precio:${PROP}`, tipo: 'compra', centavos: 13_415 }]);
    expect((await pedir('/inicio')).pendientes).toContainEqual({ codigo: 'sin_billetera', cantidad: 1 });
    expect(await cambiar({ tipo: 'asignar', clave: `precio:${PROP}`, billetera: (await billetera('Bybit')).id })).toMatchObject({ status: 200 });
    r = await ver();
    // Pasó antes de cargar la billetera: hoy tiene lo mismo, y arrancó con más.
    expect(r).toMatchObject({ porAsignar: [], billeteras: [{ nombre: 'Bybit', saldoCentavos: 100_000 }], ganancia: { realizadaCentavos: 86_585 },
      plata: { inicial: 1_240_000 + 100_000 + 500_000 + 13_415, compras: -13_415, comisiones: -2_300, sinAsignar: 0, final: 1_837_700 + 100_000 } });
    expect(cierra(r)).toBe(true);
    expect((await pedir('/cuentas')).cuentas[0].precio).toEqual({ centavos: 13_415, billetera: r.billeteras[0].id });
  });

  it('mueve, corrige, anula y elimina billeteras', async () => {
    const hoy = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Argentina/Buenos_Aires' }).format(new Date());
    const { id } = await billetera('Bybit');
    await cambiar({ tipo: 'crear', nombre: 'Metamask', saldoCentavos: 0 });
    const mm = (await billetera('Metamask')).id;
    expect(await cambiar({ tipo: 'traspaso', billetera: id, destino: mm, centavos: 40_000, comisionCentavos: 100, dia: hoy })).toMatchObject({ status: 200 });
    expect([(await billetera('Bybit')).saldoCentavos, (await billetera('Metamask')).saldoCentavos]).toEqual([60_000, 39_900]);
    await cambiar({ tipo: 'corregir_saldo', billetera: mm, saldoCentavos: 39_000 });
    const r = await ver(hoy.slice(0, 7));
    expect(r.movimientos[0]).toMatchObject({ tipo: 'ajuste', centavos: -900, saldoDespuesCentavos: 39_000 });
    expect(cierra(r)).toBe(true);
    expect(await cambiar({ tipo: 'eliminar', billetera: mm })).toMatchObject({ status: 422, code: 'CAMBIO_INVALIDO' });
    await cambiar({ tipo: 'anular', movimiento: r.movimientos[0].movimiento });
    expect((await billetera('Metamask')).saldoCentavos).toBe(39_900);
    await cambiar({ tipo: 'crear', nombre: 'Error', saldoCentavos: 777 });
    expect(await cambiar({ tipo: 'eliminar', billetera: (await billetera('Error')).id })).toMatchObject({ status: 200 });
    expect(await billetera('Error')).toMatchObject({ activa: false, saldoCentavos: 0 });
  });

  it('nadie usa la billetera de otro, y un pedido mal formado se rechaza', async () => {
    const { id } = await billetera('Bybit');
    for (const cambio of [{ tipo: 'corregir_saldo', billetera: id, saldoCentavos: 0 }, { tipo: 'eliminar', billetera: id }, { tipo: 'renombrar', billetera: id, nombre: 'Mía' }])
      expect(await cambiar(cambio, 'ajena')).toMatchObject({ status: 422, code: 'CAMBIO_INVALIDO' });
    expect((await billetera('Bybit')).saldoCentavos).toBe(60_000);
    for (const malo of [{ tipo: 'crear', nombre: '', saldoCentavos: 0 }, { tipo: 'aporte', billetera: id, centavos: 1.5, dia: '2026-12-20' }, { tipo: 'traspaso', billetera: id, centavos: 1, dia: '2026-12-20' }, { tipo: 'otro' }, null])
      expect((await cambiar(malo)).code).toBe('PEDIDO_INVALIDO');
    expect((await pedir('/inicio', undefined, 'nadie')).status).toBe(401);
  });
});
