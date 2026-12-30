import type pg from 'pg';
import { transaccion } from '../../DataBase/db';
import { revisarCambioDeUsuario, type CambioDeUsuario } from '../../Domain/Administracion/revisar-cambio-de-usuario';
import { conSenal } from '../../Domain/Conectores/estado-de-conectores';
import { ErrorApp } from '../../Middlewares/errores';
import { auditarAdministracion, historialDeAdministracion } from '../../Models/Administracion/MD_TB_Auditoria';
import { borrarSegundoFactor } from '../../Models/Administracion/MD_TB_SegundosFactores';
import { bloquearUsuarios, cortarAccesos, guardarUsuario, todosLosUsuarios } from '../../Models/Administracion/MD_TB_UsuariosDeAdministracion';

/** Todos los usuarios, activos o no. `yo`: el Admin Master que mira. */
export async function usuariosDeNodal(pool: pg.Pool, autorId: string, ahora = new Date()) {
  return (await todosLosUsuarios(pool)).map((u) => ({
    id: u.id, nombre: u.nombre, email: u.email, rol: u.rol, estado: u.estado, comisionBps: u.comision_bps, yo: u.id === autorId, identidades: u.identidades,
    creadoAt: u.creado_at.toISOString(), solicitadoAt: u.solicitado_at.toISOString(),
    conector: u.pcs ? { enLinea: conSenal(u.ultima_senal_at?.toISOString() ?? null, ahora), ultimaSenalAt: u.ultima_senal_at?.toISOString() ?? null } : null,
  }));
}

/** Cambia el acceso de un usuario y lo deja en el historial, todo o nada. */
export const cambiarUsuario = (autorId: string, cambio: CambioDeUsuario) => transaccion(async (cliente) => {
  const usuarios = await bloquearUsuarios(cliente, cambio.usuario);
  // Se vuelve a mirar con la fila bloqueada: otro Admin Master pudo sacarle el rol recién.
  if (!usuarios.some((u) => u.id === autorId && u.rol === 'master' && u.estado === 'activo')) throw new ErrorApp(403, 'SIN_PERMISO', 'Ya no sos Admin Master.');
  const actual = usuarios.find((u) => u.id === cambio.usuario);
  const r = revisarCambioDeUsuario(cambio, autorId, actual);
  if ('error' in r) throw new ErrorApp(422, 'CAMBIO_INVALIDO', r.error);
  await guardarUsuario(cliente, r.queda);
  if (cambio.tipo === 'desactivar') await cortarAccesos(cliente, cambio.usuario);
  // Si vuelve a ser Admin Master, lo activa de nuevo: también sirve si perdió el celular.
  if (r.queda.rol !== 'master') await borrarSegundoFactor(cliente, cambio.usuario);
  const datos = ({ nombre, rol, estado, comision_bps }: typeof r.queda) => ({ nombre, rol, estado, comisionBps: comision_bps });
  await auditarAdministracion(cliente, autorId, cambio.tipo, cambio.usuario, { antes: datos(actual!), despues: datos(r.queda) });
});

export const historial = async (pool: pg.Pool) => (await historialDeAdministracion(pool)).map(({ at, ...h }) => ({ ...h, at: at.toISOString() }));
