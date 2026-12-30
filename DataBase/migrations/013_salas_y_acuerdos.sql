-- Una sala depende de donde está su admin: moverlo a él mueve la sala entera. No se guarda dos veces.
-- Las tablas ya estaban desde el principio, sin usar: sobra quién es la sala padre y el historial de miembros (queda en auditoria).
drop table sala_miembros;
alter table salas drop column sala_padre_id;
alter table salas add constraint salas_admin unique (admin_id);
create unique index salas_nombre on salas (lower(nombre));
-- null: directo con NODAL.
alter table usuarios add column sala_id uuid references salas(id);

-- Cómo se reparte la ganancia de un trader desde ese mes hasta el próximo acuerdo. NODAL se queda con el resto: siempre suma 100%.
create table acuerdos (
  usuario_id uuid not null references usuarios(id),
  desde text not null check (desde ~ '^\d{4}-(0[1-9]|1[0-2])$'),
  trader_bps int not null check (trader_bps between 0 and 10000),
  primary key (usuario_id, desde)
);
create table acuerdos_admins (
  usuario_id uuid not null,
  desde text not null,
  admin_id uuid not null references usuarios(id),
  bps int not null check (bps between 1 and 10000),
  primary key (usuario_id, desde, admin_id),
  foreign key (usuario_id, desde) references acuerdos on delete cascade
);

-- La comisión única pasa a ser el acuerdo de todos los meses que ya hay.
insert into acuerdos (usuario_id, desde, trader_bps) select id, '2020-01', 10000 - comision_bps from usuarios where comision_bps is not null;
alter table usuarios drop column comision_bps;
