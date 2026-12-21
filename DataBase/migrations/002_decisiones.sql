-- Las decisiones del trader apuntan a la clave de una incidencia y guardan la solución
-- elegida. Confirmar un payout o un depósito/retiro es una decisión más: sobran sus tablas.
drop table payouts;
drop table movimientos_broker;

alter table decisiones drop constraint decisiones_tipo_check;
alter table decisiones rename column tipo to solucion;
alter table decisiones rename column objetivo to clave;
alter table decisiones add constraint decisiones_solucion_check check (solucion in (
  'asignar_cuentas_prop', 'confirmar_sin_cobertura', 'elegir_trade_del_broker', 'asignar_trade_del_broker',
  'confirmar_props_sin_broker', 'confirmar_movimiento', 'es_un_trade_no_informado', 'confirmar_payout',
  'no_es_payout', 'cerrar_trade', 'indicar_cuenta_funded', 'cargar_regla_del_programa', 'confirmar_tipo_de_cuenta'));
-- Una sola decisión vigente por cosa: para cambiarla se anula la anterior.
create unique index decisiones_una_vigente on decisiones (usuario_id, clave) where anulada_at is null;
