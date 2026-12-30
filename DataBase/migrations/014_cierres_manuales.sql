-- Un cierre no se pisa: si se reabre el mes, queda guardado, y al cerrar de nuevo es otra versión.
alter table cierres drop constraint cierres_pkey;
alter table cierres add column id uuid primary key default gen_random_uuid();
alter table cierres add column version int not null default 1;
-- Todo lo que muestra el informe, como estaba ese día. null: viene de la app anterior, que no lo tiene.
alter table cierres add column detalle jsonb;
alter table cierres add column nota text;
alter table cierres add column reabierto_at timestamptz;
alter table cierres add column reabierto_por uuid references usuarios(id);
alter table cierres add column motivo_reapertura text;
alter table cierres add constraint cierres_reapertura check ((reabierto_at is null) = (reabierto_por is null) and (reabierto_at is null) = (motivo_reapertura is null));
alter table cierres add constraint cierres_versiones unique (usuario_id, periodo, version);
create unique index cierres_vigentes on cierres (usuario_id, periodo) where reabierto_at is null;

-- Pidió rehacer su punto de partida y espera que un Admin Master lo autorice.
alter table usuarios add column rehacer_partida_at timestamptz;
