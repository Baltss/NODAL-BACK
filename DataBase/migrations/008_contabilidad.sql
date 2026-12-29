-- Comisión acordada con cada usuario, en centésimos de punto (4000 = 40%). Sin acuerdo rigen los tramos de la mesa.
alter table usuarios add column comision_bps int check (comision_bps between 0 and 10000);

-- Dónde guarda el trader la plata que no está en el broker: billeteras y bancos.
create table billeteras (
  id uuid primary key default gen_random_uuid(),
  usuario_id uuid not null references usuarios(id),
  nombre text not null check (length(trim(nombre)) > 0),
  creado_at timestamptz not null default now(),
  baja_at timestamptz
);
create unique index billeteras_nombre on billeteras (usuario_id, lower(nombre)) where baja_at is null;

-- Lo que carga el trader. Compras, payouts y movimientos del broker no se guardan acá: salen de sus decisiones.
-- conteo: cuánto tenía la billetera en ese momento, según el trader.
create table movimientos_billetera (
  id uuid primary key default gen_random_uuid(),
  billetera_id uuid not null references billeteras(id),
  tipo text not null check (tipo in ('conteo', 'aporte', 'retiro', 'traspaso')),
  centavos bigint not null check (centavos > 0 or tipo = 'conteo'),
  destino_id uuid references billeteras(id),
  comision_centavos bigint not null default 0 check (comision_centavos >= 0),
  at timestamptz not null,
  nota text,
  autor_id uuid not null references usuarios(id),
  creado_at timestamptz not null default now(),
  anulado_at timestamptz,
  check ((tipo = 'traspaso') = (destino_id is not null)),
  check (destino_id <> billetera_id)
);
create index movimientos_billetera_vigentes on movimientos_billetera (billetera_id) where anulado_at is null;

-- El origen de la plata de una compra pasa a ser la billetera; "saldo generado" no decía cuál: queda por asignar.
update decisiones set datos = (datos - 'origenFondos') || case when datos ->> 'origenFondos' = 'aporte_trader' then '{"billetera":"personal"}'::jsonb else '{}'::jsonb end
 where solucion = 'cargar_precio';
