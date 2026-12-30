import type pg from 'pg';
import { transaccion } from '../../DataBase/db';
import { revisarCambioDeUsuario, type CambioDeUsuario } from '../../Domain/Administracion/revisar-cambio-de-usuario';
import { adminsDeArriba } from '../../Domain/Administracion/revisar-cambio-de-sala';
import { conSenal } from '../../Domain/Conectores/estado-de-conectores';
import { periodoDe } from '../../Domain/Periodos/periodo';
import { ErrorApp } from '../../Middlewares/errores';
import { guardarAcuerdo, todosLosAcuerdos } from '../../Models/Administracion/MD_TB_Acuerdos';
import { auditarAdministracion, historialDeAdministracion } from '../../Models/Administracion/MD_TB_Auditoria';
import { borrarSegundoFactor } from '../../Models/Administracion/MD_TB_SegundosFactores';
import { todasLasSalas } from '../../Models/Administracion/MD_TB_Salas';
import { bloquearUsuarios, cortarAccesos, guardarUsuario, todosLosUsuarios } from '../../Models/Administracion/MD_TB_UsuariosDeAdministracion';

/** Todos los usuarios, activos o no, y las salas. `yo`: el Admin Master que mira. */
export async function usuariosDeNodal(pool: pg.Pool, autorId: string, ahora = new Date()) {
  const [usuarios, salas, acuerdos] = await Promise.all([todosLosUsuarios(pool), todasLasSalas(pool), todosLosAcuerdos(pool)]);
  return { salas: salas.map((s) => ({ id: s.id, nombre: s.nombre, admin: s.admin_id })), usuarios: usuarios.map((u) => ({
    id: u.id, nombre: u.nombre, email: u.email, rol: u.rol, estado: u.estado, yo: u.id === autorId, sala: u.sala_id, adminsDeArriba: adminsDeArriba(u.id, { usuarios, salas }),
    acuerdos: acuerdos.filter((a) => a.usuario === u.id).map(({ desde, traderBps, admins }) => ({ desde, traderBps, admins })), ultimoCierre: u.ultimo_cierre, pidioRehacerPartidaAt: u.rehacer_partida_at?.toISOString() ?? null, identidades: u.identidades,
    creadoAt: u.creado_at.toISOString(), solicitadoAt: u.solicitado_at.toISOString(),
    conector: u.pcs ? { enLinea: conSenal(u.ultima_senal_at?.toISOString() ?? null, ahora), ultimaSenalAt: u.ultima_senal_at?.toISOString() ?? null } : null,
  })) };
}

/** Se vuelve a mirar con la fila bloqueada: otro Admin Master pudo sacarle el rol recién. */
export function exigirQueSigaSiendoMaster(usuarios: readonly { id: string; rol: string; estado: string }[], autorId: string) {
  if (!usuarios.some((u) => u.id === autorId && u.rol === 'master' && u.estado === 'activo')) throw new ErrorApp(403, 'SIN_PERMISO', 'Ya no sos Admin Master.');
}

/** Cambia el acceso de un usuario y lo deja en el historial, todo o nada. */
export const cambiarUsuario = (autorId: string, cambio: CambioDeUsuario, ahora = new Date()) => transaccion(async (cliente) => {
  const usuarios = await bloquearUsuarios(cliente, cambio.usuario);
  exigirQueSigaSiendoMaster(usuarios, autorId);
  const actual = usuarios.find((u) => u.id === cambio.usuario);
  const sala = (await todasLasSalas(cliente)).find((s) => s.admin_id === cambio.usuario);
  const r = revisarCambioDeUsuario(cambio, autorId, actual, sala?.nombre);
  if ('error' in r) throw new ErrorApp(422, 'CAMBIO_INVALIDO', r.error);
  await guardarUsuario(cliente, r.queda);
  if (cambio.tipo === 'aprobar') await guardarAcuerdo(cliente, { usuario: cambio.usuario, desde: periodoDe(ahora), traderBps: 10_000 - cambio.comisionBps, admins: [] });
  if (cambio.tipo === 'desactivar') await cortarAccesos(cliente, cambio.usuario);
  // Si vuelve a ser Admin Master, lo activa de nuevo: también sirve si perdió el celular.
  if (r.queda.rol !== 'master') await borrarSegundoFactor(cliente, cambio.usuario);
  const datos = ({ nombre, rol, estado }: typeof r.queda) => ({ nombre, rol, estado });
  await auditarAdministracion(cliente, autorId, cambio.tipo, cambio.usuario, { antes: datos(actual!), despues: { ...datos(r.queda), ...(cambio.tipo === 'aprobar' && { comisionBps: cambio.comisionBps }) } });
});

export const historial = async (pool: pg.Pool) => (await historialDeAdministracion(pool)).map(({ at, ...h }) => ({ ...h, at: at.toISOString() }));
