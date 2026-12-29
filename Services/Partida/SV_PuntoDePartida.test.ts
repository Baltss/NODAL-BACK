import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { migrar } from '../../DataBase/migrar';
import { estadoDelTitular } from '../Titular/SV_Titular';
import { cerrarPeriodo } from '../Cierres/SV_Cierres';
import { cambiarCuentas } from '../Cuentas/SV_CuentasProp';
import { hacerPuntoDePartida } from './SV_PuntoDePartida';

// Necesita una base de prueba vacía: TEST_DATABASE_URL (la usan los servicios como DATABASE_URL).
const url = process.env.TEST_DATABASE_URL;
if (url) process.env.DATABASE_URL = url;
const { db } = await import('../../DataBase/db');

const U = '11111111-1111-1111-1111-111111111111';
const PC = '22222222-2222-2222-2222-222222222222';
const lucid = (n: string) => ({ accountName: `LFE0509810921${n}`, connectionName: 'Lucid', cashValue: 50_000, netLiquidation: 50_000 });

const inventario = (id: string, at: string, cuentas: object[]) => db().query('insert into ninja_inventarios (conector_id, event_id, observado_at, cuentas) values ($1, $2, $3, $4)', [PC, id, at, JSON.stringify(cuentas)]);

describe.skipIf(!url)('punto de partida, precios y cierre', () => {
  beforeAll(async () => {
    await db().query('drop schema public cascade; create schema public;');
    await migrar(db());
    await db().query(`insert into usuarios (id, email, nombre, rol) values ('${U}', 't@x', 'T', 'trader')`);
    await db().query(`insert into conectores (id, usuario_id) values ('${PC}', '${U}')`);
    // 0001 vive antes del punto de partida (heredada); 0002 y 0003 se compran después.
    await inventario('i1', '2026-12-01T10:00:00Z', [lucid('0001'), { ...lucid('0001'), accountName: '2234971' }]);
  });
  afterAll(() => db().end());

  it('sin punto de partida, lo único que pide es hacerlo; el momento lo fija el servidor', async () => {
    const antes = await estadoDelTitular(db(), U, new Date('2026-12-02T00:00:00Z'));
    expect(antes.incidencias.map((i) => i.codigo)).toEqual(['sin_punto_de_partida']);
    await hacerPuntoDePartida(U, U, { arrastreCentavos: 150_000, billeteras: [] }, new Date('2026-12-02T00:00:00Z'));
    await inventario('i2', '2026-12-05T10:00:00Z', [lucid('0001'), lucid('0002'), lucid('0003')]);
    const despues = await estadoDelTitular(db(), U, new Date('2026-12-06T00:00:00Z'));
    expect(despues.partida).toEqual({ at: '2026-12-02T00:00:00.000Z', arrastreHeredadoCentavos: 150_000 });
    // Solo las compradas después piden precio; la heredada no.
    expect(despues.incidencias.filter((i) => i.estado === 'abierta').map((i) => i.clave).sort())
      .toEqual(['precio:LFE05098109210002', 'precio:LFE05098109210003']);
  });

  it('el modal de precios registra todo o nada', async () => {
    const ahora = new Date('2026-12-06T00:00:00Z');
    const precio = (n: string, centavos: number) => ({ tipo: 'precio' as const, cuenta: `LFE0509810921${n}`, centavos, billetera: 'personal' });
    await expect(cambiarCuentas(U, U, [precio('0002', 13_415), precio('0003', -1)], ahora)).rejects.toMatchObject({ code: 'CAMBIO_INVALIDO' });
    expect((await db().query('select count(*)::int n from decisiones')).rows[0].n).toBe(1);
    await cambiarCuentas(U, U, [precio('0002', 13_415), precio('0003', 13_415)], ahora);
    const estado = await estadoDelTitular(db(), U, ahora);
    expect(estado.incidencias.filter((i) => i.estado === 'abierta' && i.codigo === 'precio_pendiente')).toEqual([]);
    expect(estado.resumen('2026-12')).toMatchObject({ cuentasCompradas: 2, cuentasSinPrecio: 0, arrastrePendienteCentavos: 150_000 });
  });

  it('cierra un mes terminado una sola vez; el mes en curso no se cierra', async () => {
    await expect(cerrarPeriodo(db(), U, U, '2026-12', new Date('2026-12-20T00:00:00Z'))).rejects.toMatchObject({ code: 'PERIODO_EN_CURSO' });
    const ahora = new Date('2027-01-02T00:00:00Z');
    const cierre = await cerrarPeriodo(db(), U, U, '2026-12', ahora);
    expect(cierre.resumen.periodo).toBe('2026-12');
    await expect(cerrarPeriodo(db(), U, U, '2026-12', ahora)).rejects.toMatchObject({ code: 'PERIODO_CERRADO' });
  });
});
