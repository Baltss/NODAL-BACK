export type UsuarioAdministrado = Readonly<{ id: string; nombre: string; rol: 'master' | 'trader'; estado: 'pendiente' | 'activo' | 'revocado'; comision_bps: number | null }>;

export type CambioDeUsuario =
  /** Le da acceso a quien lo pidió. */
  | Readonly<{ tipo: 'aprobar'; usuario: string; nombre: string; comisionBps: number }>
  | Readonly<{ tipo: 'rechazar'; usuario: string }>
  | Readonly<{ tipo: 'nombre'; usuario: string; nombre: string }>
  | Readonly<{ tipo: 'rol'; usuario: string; rol: UsuarioAdministrado['rol'] }>
  | Readonly<{ tipo: 'desactivar'; usuario: string }>
  | Readonly<{ tipo: 'reactivar'; usuario: string }>;

/** Cómo queda el usuario, o por qué no se puede. Nadie cambia su propio acceso: así siempre queda un Admin Master. */
export function revisarCambioDeUsuario(cambio: CambioDeUsuario, autorId: string, actual: UsuarioAdministrado | undefined): { error: string } | { queda: UsuarioAdministrado } {
  if (!actual) return { error: 'Ese usuario ya no existe. Actualizá la página.' };
  const { nombre: n, estado, rol } = actual;
  const nombre = 'nombre' in cambio ? cambio.nombre.trim() : n;
  if (!nombre) return { error: 'Poné un nombre.' };
  const propio = autorId === actual.id;
  if (cambio.tipo === 'aprobar') return estado !== 'pendiente' ? { error: `${n} ya no tiene un pedido pendiente. Actualizá la página.` } : { queda: { ...actual, nombre, comision_bps: cambio.comisionBps, estado: 'activo' } };
  if (cambio.tipo === 'rechazar') return estado !== 'pendiente' ? { error: `${n} ya no tiene un pedido pendiente. Actualizá la página.` } : { queda: { ...actual, estado: 'revocado' } };
  if (cambio.tipo === 'reactivar') return estado !== 'revocado' ? { error: `${n} no está desactivado. Actualizá la página.` } : { queda: { ...actual, estado: 'activo' } };
  if (estado !== 'activo') return { error: `${n} no está activo.` };
  if (cambio.tipo === 'nombre') return { queda: { ...actual, nombre } };
  if (propio) return { error: cambio.tipo === 'rol' ? 'No podés cambiar tu propio rol. Lo tiene que hacer otro Admin Master.' : 'No podés desactivar tu propio acceso.' };
  if (cambio.tipo === 'rol') return { queda: { ...actual, rol: cambio.rol } };
  return rol === 'master' ? { error: `${n} es Admin Master. Primero cambiale el rol.` } : { queda: { ...actual, estado: 'revocado' } };
}
