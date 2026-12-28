-- Un movimiento del broker se registra con cuánto fue depósito o retiro y cuánto trades que no
-- llegaron: confirmar_movimiento alcanza y es_un_trade_no_informado sobra.
alter table decisiones drop constraint decisiones_solucion_check;
alter table decisiones add constraint decisiones_solucion_check check (solucion in (
  'conciliar', 'eliminar', 'cerrar_trade', 'confirmar_sin_cobertura', 'confirmar_props_sin_broker',
  'confirmar_movimiento', 'confirmar_payout', 'no_es_payout', 'indicar_cuenta_funded',
  'confirmar_tipo_de_cuenta', 'confirmar_punto_de_partida', 'cargar_precio', 'confirmar_plan', 'confirmar_piso', 'marcar_quemada'));
