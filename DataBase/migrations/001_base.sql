-- NODAL v2: solo tablas y restricciones. Sin funciones, triggers ni vistas.
-- Lo que se puede calcular (trades, coberturas, saldos, quemas, propuestas de
-- payout o de depósito/retiro) no se guarda: lo calcula el backend desde los
-- hechos crudos de Ninja y las decisiones del trader.

create table usuarios (
  id uuid primary key default gen_random_uuid(),
  email text not null unique,
  nombre text not null,
  rol text not null check (rol in ('master', 'admin', 'trader')),
  estado text not null default 'pendiente' check (estado in ('pendiente', 'activo', 'revocado')),
  creado_at timestamptz not null default now()
);

-- Salas de admins con traders a cargo; una sala puede colgar de otra.
create table salas (
  id uuid primary key default gen_random_uuid(),
  nombre text not null,
  admin_id uuid not null references usuarios(id),
  sala_padre_id uuid references salas(id),
  creado_at timestamptz not null default now()
);

create table sala_miembros (
  sala_id uuid not null references salas(id),
  usuario_id uuid not null references usuarios(id),
  desde timestamptz not null default now(),
  hasta timestamptz,
  primary key (sala_id, usuario_id, desde)
);

-- Personas cuyas PCs y cuentas opera el trader.
create table identidades (
  id uuid primary key default gen_random_uuid(),
  usuario_id uuid not null references usuarios(id),
  nombre text not null,
  color text,
  creado_at timestamptz not null default now(),
  baja_at timestamptz
);

-- Una instalación del conector = una PC. Tiene un solo dueño.
create table conectores (
  id uuid primary key default gen_random_uuid(),
  usuario_id uuid not null references usuarios(id),
  identidad_id uuid references identidades(id),
  version text,
  ultima_senal_at timestamptz,
  creado_at timestamptz not null default now(),
  revocado_at timestamptz
);

create table conector_sesiones (
  conector_id uuid primary key references conectores(id),
  access_hash text not null unique,
  access_expira_at timestamptz not null,
  refresh_hash text not null unique,
  refresh_expira_at timestamptz not null
);

create table codigos_enlace (
  codigo_hash text primary key,
  usuario_id uuid not null references usuarios(id),
  identidad_id uuid references identidades(id),
  expira_at timestamptz not null,
  usado_at timestamptz
);

-- Hechos crudos de NinjaTrader, tal como llegan (append-only).
create table ninja_eventos (
  id bigserial primary key,
  conector_id uuid not null references conectores(id),
  event_id text not null,
  tipo text not null check (tipo in ('execution', 'position', 'balance')),
  cuenta text not null,
  conexion text not null,
  instrumento text,
  ocurrido_at timestamptz not null,
  recibido_at timestamptz not null default now(),
  payload jsonb not null,
  unique (conector_id, event_id)
);
-- La misma ejecución vista desde dos PCs es un solo hecho.
create unique index ninja_eventos_ejecucion_unica on ninja_eventos (cuenta, (payload ->> 'executionId')) where tipo = 'execution';
create index ninja_eventos_cuenta_tiempo on ninja_eventos (cuenta, ocurrido_at);

create table ninja_inventarios (
  id bigserial primary key,
  conector_id uuid not null references conectores(id),
  event_id text not null,
  observado_at timestamptz not null,
  recibido_at timestamptz not null default now(),
  cuentas jsonb not null,
  unique (conector_id, event_id)
);
create index ninja_inventarios_conector_tiempo on ninja_inventarios (conector_id, observado_at);

-- Cuentas por su número (nunca por nombre de conexión). La compra vive en la
-- cuenta: un reinicio o una cuenta nueva siempre traen un número nuevo.
create table cuentas (
  id uuid primary key default gen_random_uuid(),
  usuario_id uuid not null references usuarios(id),
  numero text not null,
  tipo text not null check (tipo in ('broker', 'prop')),
  programa text,
  identidad_id uuid references identidades(id),
  origen_cuenta_id uuid references cuentas(id),
  comprada_el date,
  precio_cents bigint check (precio_cents >= 0),
  origen_fondos text check (origen_fondos in ('aporte_trader', 'saldo_generado')),
  alta_at timestamptz not null default now(),
  unique (usuario_id, numero),
  check (tipo = 'prop' or programa is null)
);

-- Lo que el trader resolvió a mano. El motor lo aplica en cada recálculo.
create table decisiones (
  id bigserial primary key,
  usuario_id uuid not null references usuarios(id),
  tipo text not null check (tipo in ('asignar_cuentas', 'unir', 'justificar', 'cerrar_trade', 'eliminar')),
  objetivo text not null,
  datos jsonb not null default '{}',
  motivo text not null check (length(trim(motivo)) > 0),
  autor_id uuid not null references usuarios(id),
  creado_at timestamptz not null default now(),
  anulada_at timestamptz
);
create index decisiones_usuario on decisiones (usuario_id) where anulada_at is null;

-- Payouts confirmados por el trader (los propuestos se calculan).
create table payouts (
  id bigserial primary key,
  cuenta_id uuid not null references cuentas(id),
  ocurrido_at timestamptz not null,
  monto_cents bigint not null check (monto_cents > 0),
  confirmado_por uuid not null references usuarios(id),
  confirmado_at timestamptz not null default now(),
  cobrado_cents bigint check (cobrado_cents >= 0),
  cobrado_at timestamptz,
  unique (cuenta_id, ocurrido_at)
);

-- Depósitos y retiros del broker registrados o confirmados por el trader.
create table movimientos_broker (
  id bigserial primary key,
  cuenta_id uuid not null references cuentas(id),
  tipo text not null check (tipo in ('deposito', 'retiro')),
  ocurrido_at timestamptz not null,
  monto_cents bigint not null check (monto_cents > 0),
  comision_cents bigint not null default 0 check (comision_cents >= 0),
  registrado_por uuid not null references usuarios(id),
  registrado_at timestamptz not null default now()
);

create table auditoria (
  id bigserial primary key,
  usuario_id uuid references usuarios(id),
  accion text not null,
  objetivo text,
  datos jsonb,
  creado_at timestamptz not null default now()
);
