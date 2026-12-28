-- Lo que la app no puede saber de una cuenta lo confirma el trader: su plan, su piso actual o
-- que se quemó. Reemplazan a cargar_regla_del_programa, que nunca se usó.
alter table decisiones drop constraint decisiones_solucion_check;
alter table decisiones add constraint decisiones_solucion_check check (solucion in (
  'conciliar', 'eliminar', 'cerrar_trade', 'confirmar_sin_cobertura', 'confirmar_props_sin_broker',
  'confirmar_movimiento', 'es_un_trade_no_informado', 'confirmar_payout', 'no_es_payout', 'indicar_cuenta_funded',
  'confirmar_tipo_de_cuenta', 'confirmar_punto_de_partida', 'cargar_precio', 'confirmar_plan', 'confirmar_piso', 'marcar_quemada'));
