import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { migrar } from '../../DataBase/migrar';
import { importar } from './importar';

// Base nueva vacía (TEST_DATABASE_URL) y una base que imita al sistema actual (TEST_OLD_DATABASE_URL).
const urlNueva = process.env.TEST_DATABASE_URL;
const urlVieja = process.env.TEST_OLD_DATABASE_URL;

const U = '11111111-1111-1111-1111-111111111111';
const PC = '22222222-2222-2222-2222-222222222222';
const DESTINO = '33333333-3333-3333-3333-333333333333';

describe.skipIf(!urlNueva || !urlVieja)('importar', () => {
  const nuevo = new pg.Pool({ connectionString: urlNueva });
  const viejo = new pg.Pool({ connectionString: urlVieja });

  beforeAll(async () => {
    await nuevo.query('drop schema public cascade; create schema public;');
    await migrar(nuevo);
    await viejo.query(`drop schema public cascade; create schema public;
      create table nodal_users (id uuid, email text, display_name text, access_role text);
      create table workspaces (id uuid, owner_user_id uuid);
      create table nodal_identities (id uuid, workspace_id uuid, first_name text, last_name text);
      create table ninja_connectors (id uuid, owner_user_id uuid, identity_id uuid, connector_version text);
      create table ninja_trade_telemetry_events (id bigserial, connector_id uuid, physical_connector_id uuid, event_id text, event_type text,
        account_name text, connection_name text, instrument text, occurred_at timestamptz, received_at timestamptz, payload jsonb);
      create table ninja_inventory_snapshots (id uuid default gen_random_uuid(), connector_id uuid, physical_connector_id uuid, event_id text,
        observed_at timestamptz, received_at timestamptz, accounts jsonb);
      insert into nodal_users values ('${U}', 'Trader@X.com', 'Trader', 'user');
      insert into ninja_connectors values ('${PC}', '${U}', null, '0.19'), ('${DESTINO}', '${U}', null, '0.19');
      -- el mismo evento repartido a dos destinos, y una ejecución anterior a la fecha pedida
      insert into ninja_trade_telemetry_events (connector_id, physical_connector_id, event_id, event_type, account_name, connection_name, occurred_at, received_at, payload) values
        ('${PC}', '${PC}', 'e1', 'execution', '2234971', 'Live', '2026-12-10T18:00:00Z', now(), '{"executionId":"X1"}'),
        ('${DESTINO}', '${PC}', 'e1', 'execution', '2234971', 'Live', '2026-12-10T18:00:00Z', now(), '{"executionId":"X1"}'),
        ('${PC}', '${PC}', 'e2', 'balance', '2234971', 'Live', '2026-12-10T18:00:01Z', now(), '{"cashValue":1}'),
        ('${PC}', '${PC}', 'e0', 'execution', '2234971', 'Live', '2026-11-30T18:00:00Z', now(), '{"executionId":"X0"}');
      insert into ninja_inventory_snapshots (connector_id, physical_connector_id, event_id, observed_at, received_at, accounts) values
        ('${PC}', '${PC}', 'i1', '2026-12-10T17:00:00.123456Z', now(), '[]'),
        ('${DESTINO}', '${PC}', 'i1', '2026-12-10T17:00:00.123456Z', now(), '[]');`);
  });
  afterAll(async () => {
    await nuevo.end();
    await viejo.end();
  });

  it('copia una sola vez cada hecho de la PC física y respeta la fecha', async () => {
    const primera = await importar(viejo, nuevo, ['trader@x.com'], '2026-12-01');
    expect(primera).toEqual({ usuarios: 1, identidades: 0, conectores: 2, eventos: 2, inventarios: 1 });

    const segunda = await importar(viejo, nuevo, ['trader@x.com'], '2026-12-01');
    expect(segunda).toMatchObject({ eventos: 0, inventarios: 0 });

    const { rows } = await nuevo.query(`select conector_id, event_id from ninja_eventos order by event_id`);
    expect(rows).toEqual([
      { conector_id: PC, event_id: 'e1' },
      { conector_id: PC, event_id: 'e2' }
    ]);
  });
});
