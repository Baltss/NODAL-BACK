/** Una persona cuyas PCs y cuentas opera el trader. */
export type CambioDeIdentidad =
  | Readonly<{ tipo: 'crear'; nombre: string }>
  | Readonly<{ tipo: 'renombrar'; identidad: string; nombre: string }>
  | Readonly<{ tipo: 'estado'; identidad: string; estado: 'activa' | 'inactiva' | 'finalizada' | 'live' }>
  | Readonly<{ tipo: 'eliminar'; identidad: string }>;

/** Ya no se opera: su PC deja de mandar datos. */
export const noSeOpera = (estado: string) => estado === 'finalizada' || estado === 'live';

/** Dice por qué no se puede, o null. Con cuentas vivas no se elimina ni se termina: nadie diría qué pasó con ellas. */
export function errorDeIdentidad(cambio: CambioDeIdentidad, activas: readonly Readonly<{ id: string; nombre: string }>[], cuentasVivas: ReadonlyMap<string, number>): string | null {
  const actual = cambio.tipo === 'crear' ? null : activas.find((i) => i.id === cambio.identidad);
  if (actual === undefined) return 'Esa identidad ya no existe. Actualizá la página.';
  if (cambio.tipo === 'eliminar' || cambio.tipo === 'estado') {
    const vivas = cambio.tipo === 'eliminar' || noSeOpera(cambio.estado) ? cuentasVivas.get(cambio.identidad) ?? 0 : 0;
    return vivas ? `${actual!.nombre} todavía tiene ${vivas} ${vivas === 1 ? 'cuenta viva' : 'cuentas vivas'}. Decí qué pasó con ${vivas === 1 ? 'ella' : 'ellas'} en Cuentas prop.` : null;
  }
  const nombre = cambio.nombre.trim().toLowerCase();
  if (!nombre) return 'Poné un nombre.';
  return activas.some((i) => i !== actual && i.nombre.toLowerCase() === nombre) ? `Ya tenés una identidad ${cambio.nombre.trim()}.` : null;
}
