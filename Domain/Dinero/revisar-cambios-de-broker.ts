import type { Decision } from '../Decisiones/aplicar-decisiones';
import { claves } from '../Incidencias/claves';
import { periodoDe } from '../Periodos/periodo';
import type { DineroDecidido } from './detectar-movimientos-de-dinero';

/** Lo que el trader registra o corrige desde Broker. */
export type CambioDeBroker =
  /** Cuánto del movimiento fue plata que entró (o salió, en negativo); el resto fue de trades que no llegaron. */
  | Readonly<{ tipo: 'dinero'; clave: string; dineroCentavos: number }>
  | Readonly<{ tipo: 'tipo_de_cuenta'; cuenta: string; es: 'broker' | 'prop' }>
  | Readonly<{ tipo: 'deshacer'; clave: string }>;

const DE_BROKER = new Set<Decision['solucion']>(['confirmar_movimiento', 'confirmar_tipo_de_cuenta']);

/** Convierte los cambios en decisiones. Con un error no se guarda ninguno; volver a registrar algo lo corrige. */
export function revisarCambiosDeBroker(cambios: readonly CambioDeBroker[], datos: Readonly<{
  dinero: readonly DineroDecidido[];
  /** Cuentas de nombre numérico, con los meses en los que operaron. */
  numericas: ReadonlyMap<string, ReadonlySet<string>>;
  decisiones: readonly Decision[];
  periodosCerrados: ReadonlySet<string>;
}>): { errores: string[]; decisiones: Decision[]; anular: string[] } {
  const errores: string[] = [];
  const decisiones: Decision[] = [];
  const anular = new Set<string>();
  const movimientos = new Map(datos.dinero.map((m) => [claves.dinero(m), m]));
  /** Meses que cambia una decisión. */
  const mesesDe = (clave: string) => {
    const m = movimientos.get(clave);
    return m ? [periodoDe(m.at)] : [...datos.numericas.get(clave.replace(/^numerica:/, '')) ?? []];
  };

  for (const c of cambios) {
    const clave = c.tipo === 'tipo_de_cuenta' ? claves.numerica(c.cuenta) : c.clave;
    let error: string | null = null;
    let nueva: Pick<Decision, 'solucion' | 'datos' | 'motivo'> | null = null;
    if (c.tipo === 'dinero') {
      const m = movimientos.get(clave);
      if (!m?.efectivoCentavos) error = 'Ese movimiento ya no existe. Actualizá la página.';
      else nueva = { solucion: 'confirmar_movimiento', datos: { dineroCentavos: c.dineroCentavos, tradesCentavos: m.efectivoCentavos - c.dineroCentavos }, motivo: 'Registrado en Broker' };
    } else if (c.tipo === 'tipo_de_cuenta') {
      if (!datos.numericas.has(c.cuenta)) error = `${c.cuenta} no es una de tus cuentas por confirmar.`;
      nueva = { solucion: 'confirmar_tipo_de_cuenta', datos: { tipo: c.es }, motivo: 'Confirmada en Broker' };
    } else if (!datos.decisiones.some((d) => d.clave === clave && DE_BROKER.has(d.solucion))) error = 'Ese cambio ya se deshizo. Actualizá la página.';

    const cerrado = mesesDe(clave).find((p) => datos.periodosCerrados.has(p));
    if (!error && cerrado) error = `El período ${cerrado} ya está cerrado: no se modifica.`;
    if (!error && anular.has(clave)) error = 'Hay dos cambios para lo mismo.';
    if (error) { errores.push(error); continue; }
    anular.add(clave);
    if (nueva) decisiones.push({ clave, ...nueva });
  }
  return { errores, decisiones, anular: [...anular] };
}
