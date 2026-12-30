-- Administrar una sala sale de tener una sala, no de un rol aparte: el rol dice solo si es Admin Master.
update usuarios set rol = 'trader' where rol = 'admin';
alter table usuarios drop constraint usuarios_rol_check;
alter table usuarios add constraint usuarios_rol_check check (rol in ('master', 'trader'));

-- Cuándo pidió entrar por última vez.
alter table usuarios add column solicitado_at timestamptz not null default now();
update usuarios set solicitado_at = creado_at;

-- Código del celular que Admin Master pone además de Google.
create table segundos_factores (
  usuario_id uuid primary key references usuarios(id),
  secreto text not null,
  -- null: todavía no confirmó el primer código.
  activado_at timestamptz,
  -- Un código no sirve dos veces.
  ultimo_paso bigint not null default 0,
  fallas int not null default 0,
  bloqueado_hasta timestamptz
);
alter table sesiones add column segundo_factor_at timestamptz;

create index auditoria_administracion on auditoria (id desc) where accion like 'admin:%';
