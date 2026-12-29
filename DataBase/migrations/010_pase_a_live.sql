-- live: pasó a Live y no se opera más.
alter table identidades add column estado text not null default 'activa' check (estado in ('activa', 'inactiva', 'finalizada', 'live'));

alter table decisiones drop constraint decisiones_solucion_check;
alter table decisiones add constraint decisiones_solucion_check check (solucion in (
  'conciliar', 'eliminar', 'cerrar_trade', 'confirmar_sin_cobertura', 'confirmar_props_sin_broker',
  'confirmar_movimiento', 'confirmar_payout', 'no_es_payout', 'indicar_cuenta_funded',
  'confirmar_tipo_de_cuenta', 'confirmar_punto_de_partida', 'cargar_precio', 'confirmar_plan', 'confirmar_piso', 'marcar_quemada',
  'ya_la_tenia', 'payout_manual', 'paso_a_live'));
