/** Una persona cuyas PCs y cuentas opera el trader. */
export type CambioDeIdentidad =
  | Readonly<{ tipo: 'crear'; nombre: string }>
  | Readonly<{ tipo: 'renombrar'; identidad: string; nombre: string }>
  | Readonly<{ tipo: 'eliminar'; identidad: string }>;

/** Dice por qué no se puede, o null. Una identidad con cuentas vivas no se elimina: sus trades quedarían sin dueño. */
export function errorDeIdentidad(cambio: CambioDeIdentidad, activas: readonly Readonly<{ id: string; nombre: string }>[], cuentasVivas: ReadonlyMap<string, number>): string | null {
  const actual = cambio.tipo === 'crear' ? null : activas.find((i) => i.id === cambio.identidad);
  if (actual === undefined) return 'Esa identidad ya no existe. Actualizá la página.';
  if (cambio.tipo === 'eliminar') {
    const vivas = cuentasVivas.get(cambio.identidad) ?? 0;
    return vivas ? `${actual!.nombre} todavía tiene ${vivas} ${vivas === 1 ? 'cuenta viva' : 'cuentas vivas'}.` : null;
  }
  const nombre = cambio.nombre.trim().toLowerCase();
  if (!nombre) return 'Poné un nombre.';
  return activas.some((i) => i !== actual && i.nombre.toLowerCase() === nombre) ? `Ya tenés una identidad ${cambio.nombre.trim()}.` : null;
}
