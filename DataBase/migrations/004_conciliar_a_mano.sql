-- Una sola decisión, "conciliar", reemplaza a las tres que asignaban por partes
-- (cuentas, trade del broker, elegir en un conflicto). "eliminar" es el borrado lógico.
alter table decisiones drop constraint decisiones_solucion_check;
alter table decisiones add constraint decisiones_solucion_check check (solucion in (
  'conciliar', 'eliminar', 'cerrar_trade', 'confirmar_sin_cobertura', 'confirmar_props_sin_broker',
  'confirmar_movimiento', 'es_un_trade_no_informado', 'confirmar_payout', 'no_es_payout', 'indicar_cuenta_funded',
  'cargar_regla_del_programa', 'confirmar_tipo_de_cuenta', 'confirmar_punto_de_partida', 'cargar_precio'));
