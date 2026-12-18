// Copia (solo lectura sobre el sistema actual) usuarios, identidades, PCs y
// hechos crudos de Ninja a la base nueva. Se puede correr las veces que haga
// falta: lo ya copiado se ignora.
import type pg from 'pg';
import { insertarEventos, type NinjaEventoNuevo } from '../../Models/Ninja/MD_TB_NinjaEventos';
import { insertarInventarios, type NinjaInventarioNuevo } from '../../Models/Ninja/MD_TB_NinjaInventarios';

const PAGINA = 2000;

export type Resumen = { usuarios: number; identidades: number; conectores: number; eventos: number; inventarios: number };

export async function importar(viejo: pg.Pool, nuevo: pg.Pool, emails: readonly string[], desde: string): Promise<Resumen> {
  const usuarios = await viejo.query<{ id: string; email: string; nombre: string; master: boolean }>(
    `select id, email, coalesce(display_name, email) nombre, access_role::text ilike '%master%' master
       from nodal_users where lower(email) = any($1::text[])`,
    [emails.map((e) => e.toLowerCase())]
  );
  const ids = usuarios.rows.map((u) => u.id);
  for (const u of usuarios.rows)
    await nuevo.query(
      `insert into usuarios (id, email, nombre, rol, estado) values ($1, $2, $3, $4, 'activo') on conflict (id) do nothing`,
      [u.id, u.email, u.nombre, u.master ? 'master' : 'trader']
    );

  const identidades = await viejo.query<{ id: string; usuario_id: string; nombre: string }>(
    `select i.id, w.owner_user_id usuario_id, trim(i.first_name || ' ' || coalesce(i.last_name, '')) nombre
       from nodal_identities i join workspaces w on w.id = i.workspace_id where w.owner_user_id = any($1::uuid[])`,
    [ids]
  );
  for (const i of identidades.rows)
    await nuevo.query(`insert into identidades (id, usuario_id, nombre) values ($1, $2, $3) on conflict (id) do nothing`, [i.id, i.usuario_id, i.nombre]);

  // Cada instalación del conector es una PC con un solo dueño.
  const conectores = await viejo.query<{ id: string; usuario_id: string; identidad_id: string | null; version: string | null }>(
    `select id, owner_user_id usuario_id, identity_id identidad_id, connector_version version
       from ninja_connectors where owner_user_id = any($1::uuid[])`,
    [ids]
  );
  for (const c of conectores.rows)
    await nuevo.query(
      `insert into conectores (id, usuario_id, identidad_id, version) values ($1, $2, $3, $4) on conflict (id) do nothing`,
      [c.id, c.usuario_id, c.identidad_id, c.version]
    );
  const pcs = conectores.rows.map((c) => c.id);

  // El sistema actual duplica cada evento por destino; acá cuenta la PC física.
  let eventos = 0;
  for (let ultimo = 0; ; ) {
    const { rows } = await viejo.query<NinjaEventoNuevo & { id: number }>(
      `select id, coalesce(physical_connector_id, connector_id) conector_id, event_id, event_type tipo, account_name cuenta,
              connection_name conexion, instrument instrumento, occurred_at ocurrido_at, received_at recibido_at, payload
         from ninja_trade_telemetry_events
        where id > $1 and coalesce(physical_connector_id, connector_id) = any($2::uuid[]) and occurred_at >= $3
        order by id limit ${PAGINA}`,
      [ultimo, pcs, desde]
    );
    if (!rows.length) break;
    eventos += await insertarEventos(nuevo, rows);
    ultimo = rows[rows.length - 1].id;
  }

  let inventarios = 0;
  for (let ultimo = { at: '1970-01-01T00:00:00Z', id: '00000000-0000-0000-0000-000000000000' }; ; ) {
    const { rows } = await viejo.query<NinjaInventarioNuevo & { id: string }>(
      `select id, coalesce(physical_connector_id, connector_id) conector_id, event_id, observed_at observado_at, received_at recibido_at, accounts cuentas
         from ninja_inventory_snapshots
        where coalesce(physical_connector_id, connector_id) = any($1::uuid[]) and observed_at >= $2 and (observed_at, id) > ($3::timestamptz, $4::uuid)
        order by observed_at, id limit ${PAGINA}`,
      [pcs, desde, ultimo.at, ultimo.id]
    );
    if (!rows.length) break;
    inventarios += await insertarInventarios(nuevo, rows);
    const fin = rows[rows.length - 1];
    ultimo = { at: new Date(fin.observado_at).toISOString(), id: fin.id };
  }

  return { usuarios: usuarios.rowCount ?? 0, identidades: identidades.rowCount ?? 0, conectores: pcs.length, eventos, inventarios };
}
