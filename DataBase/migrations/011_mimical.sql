-- Los códigos sirven para una sola cosa: el del conector no vincula Mimical, ni al revés.
alter table codigos_enlace add column para text not null default 'conector' check (para in ('conector', 'mimical'));

-- Mimical (copiador de órdenes) vinculado en la PC del trader (sin identidad) o en la de una identidad.
create table mimical_instalaciones (
  id uuid primary key default gen_random_uuid(),
  usuario_id uuid not null references usuarios(id),
  identidad_id uuid references identidades(id),
  -- La que genera Mimical en esa PC: su credencial no sirve en otra.
  clave uuid not null,
  token_hash text not null unique,
  version text not null,
  vinculado_at timestamptz not null default now(),
  ultima_senal_at timestamptz not null default now(),
  revocado_at timestamptz
);
-- Una PC por persona: vincular otra reemplaza a la anterior.
create unique index mimical_una_por_persona on mimical_instalaciones (usuario_id, identidad_id) nulls not distinct where revocado_at is null;
