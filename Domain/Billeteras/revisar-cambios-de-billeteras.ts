import type { Decision } from '../Decisiones/aplicar-decisiones';
import { instanteDelDia, periodoDe } from '../Periodos/periodo';
import { errorDeBilletera, type EstadoDeBilleteras, type Flujo, type MovimientoCargado } from './armar-billeteras';

/** Lo que el trader carga o corrige desde Contabilidad. `dia` es AAAA-MM-DD en hora de Argentina. */
export type CambioDeBilleteras =
  | Readonly<{ tipo: 'crear'; nombre: string; saldoCentavos: number }>
  | Readonly<{ tipo: 'renombrar'; billetera: string; nombre: string }>
  | Readonly<{ tipo: 'corregir_saldo'; billetera: string; saldoCentavos: number }>
  | Readonly<{ tipo: 'eliminar'; billetera: string }>
  | Readonly<{ tipo: 'aporte' | 'retiro' | 'traspaso'; billetera: string; destino: string | null; centavos: number; comisionCentavos: number; dia: string; nota: string | null }>
  | Readonly<{ tipo: 'anular'; movimiento: string }>
  /** De dónde salió o a dónde fue una compra, un payout o un movimiento del broker ya registrado. */
  | Readonly<{ tipo: 'asignar'; clave: string; billetera: string }>;

/** Lo que hay que guardar. */
export type Guardado =
  | Readonly<{ que: 'crear'; nombre: string; saldoCentavos: number; at: string }>
  | Readonly<{ que: 'renombrar'; billetera: string; nombre: string }>
  | Readonly<{ que: 'dar_de_baja'; billetera: string }>
  | Readonly<{ que: 'mover'; movimiento: Omit<MovimientoCargado, 'id'> }>
  | Readonly<{ que: 'anular'; movimientos: readonly string[] }>
  | Readonly<{ que: 'decidir'; decision: Decision }>;

/** Revisa los cambios. Con un error no se guarda ninguno. */
export function revisarCambiosDeBilleteras(cambios: readonly CambioDeBilleteras[], datos: Readonly<{
  billeteras: EstadoDeBilleteras;
  cargados: readonly MovimientoCargado[];
  flujos: readonly Flujo[];
  decisiones: readonly Decision[];
  partidaAt: string | null;
  periodosCerrados: ReadonlySet<string>;
}>, ahora: Date): { errores: string[]; guardar: Guardado[] } {
  const errores: string[] = [];
  const guardar: Guardado[] = [];
  const { saldos } = datos.billeteras;
  const nombres = new Set(saldos.filter((b) => b.activa).map((b) => b.nombre.toLowerCase()));
  const yaAsignadas = new Set<string>();
  const cerrado = (at: string) => datos.periodosCerrados.has(periodoDe(at)) ? `El período ${periodoDe(at)} ya está cerrado: no se modifica.` : null;
  const nombreLibre = (nombre: string, propio = '') => !nombre.trim() ? 'Poné un nombre.' : nombre.trim().toLowerCase() !== propio.toLowerCase() && nombres.has(nombre.trim().toLowerCase()) ? `Ya tenés una billetera ${nombre.trim()}.` : null;
  const conteo = (billetera: string, centavos: number) => ({ tipo: 'conteo' as const, billetera, destino: null, centavos, comisionCentavos: 0, at: ahora.toISOString(), nota: null });

  const revisar = (c: CambioDeBilleteras): string | Guardado => {
    if (!datos.partidaAt) return 'Primero hacé tu punto de partida.';
    if ('billetera' in c && c.tipo !== 'asignar' && !saldos.some((b) => b.id === c.billetera && b.activa)) return 'Esa billetera ya no existe. Actualizá la página.';
    const billetera = 'billetera' in c ? saldos.find((b) => b.id === c.billetera) : undefined;
    if (c.tipo === 'crear') {
      const error = nombreLibre(c.nombre);
      nombres.add(c.nombre.trim().toLowerCase());
      return error ?? { que: 'crear', nombre: c.nombre.trim(), saldoCentavos: c.saldoCentavos, at: ahora.toISOString() };
    }
    if (c.tipo === 'renombrar') return nombreLibre(c.nombre, billetera!.nombre) ?? { que: 'renombrar', billetera: c.billetera, nombre: c.nombre.trim() };
    if (c.tipo === 'corregir_saldo') return { que: 'mover', movimiento: conteo(c.billetera, c.saldoCentavos) };
    if (c.tipo === 'eliminar') {
      const suyos = datos.cargados.filter((m) => m.billetera === c.billetera || m.destino === c.billetera);
      const usada = suyos.some((m) => m.tipo !== 'conteo') || datos.flujos.some((f) => f.billetera === c.billetera || f.destino === c.billetera);
      if (usada && billetera!.saldoCentavos !== 0) return `${billetera!.nombre} todavía tiene saldo. Pasalo a otra billetera o registrá el retiro.`;
      // Sin movimientos fue un error de carga: su saldo tampoco cuenta.
      if (!usada) guardar.push({ que: 'anular', movimientos: suyos.map((m) => m.id) });
      return { que: 'dar_de_baja', billetera: c.billetera };
    }
    if (c.tipo === 'anular') {
      const m = datos.cargados.find((x) => x.id === c.movimiento);
      if (!m) return 'Ese movimiento ya se anuló. Actualizá la página.';
      if (m.tipo === 'conteo' && datos.cargados.find((x) => x.tipo === 'conteo' && x.billetera === m.billetera) === m) return 'Es el saldo con el que cargaste la billetera. Usá Corregir saldo.';
      return cerrado(m.at) ?? { que: 'anular', movimientos: [m.id] };
    }
    if (c.tipo === 'asignar') {
      const flujo = datos.flujos.find((f) => f.clave === c.clave);
      const decision = datos.decisiones.find((d) => d.clave === c.clave);
      if (!flujo || !decision) return 'Ese movimiento ya no existe. Actualizá la página.';
      if (yaAsignadas.has(c.clave)) return 'Hay dos cambios para lo mismo.';
      yaAsignadas.add(c.clave);
      return errorDeBilletera(c.billetera, saldos) ?? cerrado(flujo.at) ?? { que: 'decidir', decision: { ...decision, datos: { ...decision.datos, billetera: c.billetera } } };
    }
    const at = instanteDelDia(c.dia, ahora);
    if (!at) return 'La fecha no puede ser futura.';
    if (at < datos.partidaAt) return 'Es anterior a tu punto de partida: ya está en el saldo con el que arrancaste.';
    if (c.centavos <= 0) return 'El importe tiene que ser mayor a cero.';
    if (c.tipo === 'traspaso' && (!c.destino || c.destino === c.billetera || !saldos.some((b) => b.id === c.destino && b.activa))) return 'Elegí a qué otra billetera pasó.';
    if (c.comisionCentavos < 0 || c.comisionCentavos >= c.centavos) return 'La comisión tiene que ser menor que el importe.';
    return cerrado(at) ?? { que: 'mover', movimiento: { tipo: c.tipo, billetera: c.billetera, destino: c.tipo === 'traspaso' ? c.destino : null, centavos: c.centavos, comisionCentavos: c.tipo === 'traspaso' ? c.comisionCentavos : 0, at, nota: c.nota?.trim() || null } };
  };
  for (const c of cambios) {
    const r = revisar(c);
    if (typeof r === 'string') errores.push(r); else guardar.push(r);
  }
  return { errores, guardar };
}
