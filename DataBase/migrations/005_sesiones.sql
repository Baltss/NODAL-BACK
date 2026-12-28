-- Login con Google. google_id es el identificador fijo de la cuenta de Google: se guarda en el
-- primer ingreso, y desde ahí un correo que cambie de dueño no alcanza para entrar.
alter table usuarios add column google_id text unique;

create table sesiones (
  token_hash text primary key,
  usuario_id uuid not null references usuarios(id),
  expira_at timestamptz not null
);
