-- Una cuenta que el trader ya tenía antes del punto de partida y que NODAL vio después, porque su PC estaba apagada.
alter table decisiones drop constraint decisiones_solucion_check;
alter table decisiones add constraint decisiones_solucion_check check (solucion in (
  'conciliar', 'eliminar', 'cerrar_trade', 'confirmar_sin_cobertura', 'confirmar_props_sin_broker',
  'confirmar_movimiento', 'confirmar_payout', 'no_es_payout', 'indicar_cuenta_funded',
  'confirmar_tipo_de_cuenta', 'confirmar_punto_de_partida', 'cargar_precio', 'confirmar_plan', 'confirmar_piso', 'marcar_quemada',
  'ya_la_tenia'));
create unique index identidades_nombre on identidades (usuario_id, lower(nombre)) where baja_at is null;
