import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { migrar } from '../../DataBase/migrar';
import { estadoDelTitular } from '../Titular/SV_Titular';
import { cerrarMes, informeDelCierre, reabrirMes } from '../Cierres/SV_Cierres';
import { cambiarCuentas } from '../Cuentas/SV_CuentasProp';
import { contestarRehacerPartida, corregirCuentas, hacerPuntoDePartida, partidaDelTitular, pedirRehacerPartida } from './SV_PuntoDePartida';

// Necesita una base de prueba vacía: TEST_DATABASE_URL (la usan los servicios como DATABASE_URL).
const url = process.env.TEST_DATABASE_URL;
if (url) process.env.DATABASE_URL = url;
const { db } = await import('../../DataBase/db');

const U = '11111111-1111-1111-1111-111111111111';
const PC = '22222222-2222-2222-2222-222222222222';
const lucid = (n: string) => ({ accountName: `LFE0509810921${n}`, connectionName: 'Lucid', cashValue: 50_000, netLiquidation: 50_000 });

const carga = (n: string, arrastreCentavos: number, v = {}) => ({ cuenta: `LFE0509810921${n}`, arrastreCentavos, etapa: 1, pisoCentavos: null, plan: null, aMano: null, ...v });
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
    await hacerPuntoDePartida(U, U, { cuentas: [carga('0001', 150_000)], billeteras: [] }, new Date('2026-12-02T00:00:00Z'));
    await inventario('i2', '2026-12-05T10:00:00Z', [lucid('0001'), lucid('0002'), lucid('0003')]);
    const despues = await estadoDelTitular(db(), U, new Date('2026-12-06T00:00:00Z'));
    expect(despues.partida).toEqual({ at: '2026-12-02T00:00:00.000Z', cuentas: [{ cuenta: 'LFE05098109210001', arrastreCentavos: 150_000, at: '2026-12-02T00:00:00.000Z', etapa: 1, pisoCentavos: 4_800_000 }] });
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
    expect(estado.resumen('2026-12')).toMatchObject({ cuentasCompradas: 2, cuentasSinPrecio: 0, flotanteCentavos: -150_000 - 2 * 13_415 });
  });

  it('cierra un mes terminado una sola vez, y desde ahí no se modifica', async () => {
    const cerrar = (periodo: string, ahora: string) => cerrarMes(db(), U, U, periodo, new Date(ahora));
    await expect(cerrar('2026-12', '2026-12-20T00:00:00Z')).rejects.toMatchObject({ code: 'CAMBIO_INVALIDO', message: expect.stringMatching(/no terminó/) });
    await expect(cerrar('2027-01', '2027-02-02T12:00:00Z')).rejects.toMatchObject({ message: expect.stringMatching(/Primero hay que cerrar 12/) });
    await cerrar('2026-12', '2027-01-02T12:00:00Z');
    await expect(cerrar('2026-12', '2027-01-02T12:00:00Z')).rejects.toMatchObject({ message: expect.stringMatching(/ya está cerrado/) });
    const precio = { tipo: 'precio' as const, cuenta: 'LFE05098109210002', centavos: 20_000, billetera: 'personal' };
    await expect(cambiarCuentas(U, U, [precio], new Date('2027-01-02T12:00:00Z'))).rejects.toMatchObject({ message: expect.stringMatching(/ya está cerrado/) });
    await expect(corregirCuentas(U, U, [carga('0001', 0)], new Date('2027-01-02T12:00:00Z'))).rejects.toMatchObject({ message: expect.stringMatching(/cerrados/) });
  });

  it('un mes cerrado conserva lo que se cerró; lo que cambió después va al que sigue abierto', async () => {
    const ahora = new Date('2027-01-10T12:00:00Z');
    const antes = (await estadoDelTitular(db(), U, ahora)).resumen('2026-12');
    // Un cambio que no pasó por la app: el cálculo de diciembre pasa a dar 100 menos.
    await db().query(`update cierres set resumen = jsonb_set(resumen, '{gananciaRealizadaCentavos}', to_jsonb($1::int)) where usuario_id = $2`, [antes.gananciaRealizadaCentavos + 10_000, U]);
    const estado = await estadoDelTitular(db(), U, ahora);
    expect(estado.resumen('2026-12').gananciaRealizadaCentavos).toBe(antes.gananciaRealizadaCentavos + 10_000);
    expect(estado.resumen('2027-01')).toMatchObject({ gananciaRealizadaCentavos: -10_000, ajusteDeCerradosCentavos: -10_000, comisionCentavos: 0 });
    expect(estado.resumen('2027-02').gananciaRealizadaCentavos).toBe(0);
  });

  it('reabrir pide el motivo y guarda las dos versiones', async () => {
    await expect(reabrirMes(U, U, '2026-12', ' ')).rejects.toMatchObject({ message: 'Escribí el motivo.' });
    await reabrirMes(U, U, '2026-12', 'Faltaba un precio');
    await expect(reabrirMes(U, U, '2026-12', 'otra vez')).rejects.toMatchObject({ message: expect.stringMatching(/no está cerrado/) });
    await cambiarCuentas(U, U, [{ tipo: 'precio', cuenta: 'LFE05098109210002', centavos: 20_000, billetera: 'personal' }], new Date('2027-01-02T12:00:00Z'));
    await cerrarMes(db(), U, U, '2026-12', new Date('2027-01-02T12:00:00Z'));
    const { rows } = await db().query(`select id, version, reabierto_at is null vigente from cierres where usuario_id = $1 order by version`, [U]);
    expect(rows.map((r) => [r.version, r.vigente])).toEqual([[1, false], [2, true]]);
    expect(await informeDelCierre(db(), rows[0].id)).toMatchObject({ trader: 'T', periodo: '2026-12', version: 1, reabierto: { por: 'T', motivo: 'Faltaba un precio' }, detalle: { cuentasCompradas: 2, operaciones: [] } });
    expect(await informeDelCierre(db(), rows[1].id)).toMatchObject({ version: 2, reabierto: null, resumen: { admins: [] } });
  });

  it('rehacer el punto de partida: lo pide el trader, lo autoriza NODAL y vuelve a empezar', async () => {
    const V = '33333333-3333-3333-3333-333333333333';
    const [PCV, dia] = ['44444444-4444-4444-4444-444444444444', (n: number) => new Date(`2027-01-0${n}T12:00:00Z`)];
    await db().query(`insert into usuarios (id, email, nombre, rol) values ('${V}', 'v@x', 'V', 'trader')`);
    await db().query(`insert into conectores (id, usuario_id) values ('${PCV}', '${V}')`);
    await db().query('insert into ninja_inventarios (conector_id, event_id, observado_at, cuentas) values ($1, $2, $3, $4)', [PCV, 'v1', '2027-01-01T10:00:00Z', JSON.stringify([{ ...lucid('0001'), accountName: '2234999' }])]);
    const partida = { cuentas: [], billeteras: [{ nombre: 'Metamask', saldoCentavos: 100 }] };
    await hacerPuntoDePartida(V, V, partida, dia(2));
    await expect(contestarRehacerPartida(V, U, true, dia(3))).rejects.toMatchObject({ message: expect.stringMatching(/ya se contestó/) });
    await pedirRehacerPartida(V, dia(3));
    expect(await partidaDelTitular(db(), V, dia(3))).toMatchObject({ sePuedeRehacer: true, pidioRehacer: true });
    await expect(pedirRehacerPartida(V, dia(3))).rejects.toMatchObject({ message: expect.stringMatching(/Ya lo pediste/) });
    await contestarRehacerPartida(V, U, true, dia(4));
    expect((await estadoDelTitular(db(), V, dia(4))).partida).toBeNull();
    await hacerPuntoDePartida(V, V, partida, dia(5)); // la misma billetera, sin chocar con la anterior
    const estado = await estadoDelTitular(db(), V, dia(5));
    expect([estado.partida?.at, estado.billeteras.saldos.map((b) => b.saldoCentavos)]).toEqual(['2027-01-05T12:00:00.000Z', expect.arrayContaining([0, 100])]);
    // Con algo ya contado no se puede.
    await expect(pedirRehacerPartida(U, dia(3))).rejects.toMatchObject({ message: expect.stringMatching(/Ya hay movimientos/) });
  });
});
