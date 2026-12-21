-- El punto de partida y los precios de compra son decisiones del trader (con su auditoría):
-- la tabla cuentas nunca se usó y duplicaría lo que se calcula desde Ninja.
drop table cuentas;

alter table decisiones drop constraint decisiones_solucion_check;
alter table decisiones add constraint decisiones_solucion_check check (solucion in (
  'asignar_cuentas_prop', 'confirmar_sin_cobertura', 'elegir_trade_del_broker', 'asignar_trade_del_broker',
  'confirmar_props_sin_broker', 'confirmar_movimiento', 'es_un_trade_no_informado', 'confirmar_payout',
  'no_es_payout', 'cerrar_trade', 'indicar_cuenta_funded', 'cargar_regla_del_programa', 'confirmar_tipo_de_cuenta',
  'confirmar_punto_de_partida', 'cargar_precio'));

-- El cierre es lo único derivado que se guarda: congela lo que se informó y cobró del mes.
create table cierres (
  usuario_id uuid not null references usuarios(id),
  periodo text not null check (periodo ~ '^\d{4}-\d{2}$'),
  resumen jsonb not null,
  incidencias_abiertas int not null check (incidencias_abiertas >= 0),
  cerrado_por uuid not null references usuarios(id),
  cerrado_at timestamptz not null default now(),
  primary key (usuario_id, periodo)
);
