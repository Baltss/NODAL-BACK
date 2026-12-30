import type { Request, Response } from 'express';
import { db } from '../../DataBase/db';
import type { CambioDeSala } from '../../Domain/Administracion/revisar-cambio-de-sala';
import type { CambioDeUsuario } from '../../Domain/Administracion/revisar-cambio-de-usuario';
import { tokenDeSesion } from '../../Middlewares/sesion';
import { hashSecreto } from '../../Security/secretos';
import { estadoDelSegundoFactor, verificarSegundoFactor } from '../../Services/Administracion/SV_SegundoFactor';
import { panelDeNodal, panelDeSala } from '../../Services/Administracion/SV_Paneles';
import { cambiarSalas } from '../../Services/Administracion/SV_Salas';
import { cambiarUsuario, historial, usuariosDeNodal } from '../../Services/Administracion/SV_Usuarios';
import { leerPeriodo } from '../../Services/Operaciones/SV_Operaciones';
import { entero, leerUno, texto, uuid } from '../leer-pedido';

export const OBR_SegundoFactor_CTS = async (_req: Request, res: Response) => {
  res.set('Cache-Control', 'no-store').json({ ok: true, ...await estadoDelSegundoFactor(db(), res.locals.sesion) });
};
export const VerificarSegundoFactor_CTS = async (req: Request, res: Response) => {
  const { codigo } = leerUno(req.body, ({ codigo: c }) => texto(c) ? { codigo: c.replace(/\s/g, '') } : null);
  await verificarSegundoFactor(res.locals.usuarioId, hashSecreto(tokenDeSesion(req)!), codigo);
  res.json({ ok: true });
};

const porcentaje = (v: unknown): v is number => entero(v) && v >= 0 && v <= 10_000;
function leerCambio({ tipo, usuario, nombre, comisionBps, rol }: Record<string, unknown>): CambioDeUsuario | null {
  if (!uuid(usuario)) return null;
  const nombreValido = texto(nombre) && nombre.length <= 120;
  if (tipo === 'aprobar') return nombreValido && porcentaje(comisionBps) ? { tipo, usuario, nombre, comisionBps } : null;
  if (tipo === 'nombre') return nombreValido ? { tipo, usuario, nombre } : null;
  if (tipo === 'rol') return rol === 'master' || rol === 'trader' ? { tipo, usuario, rol } : null;
  return tipo === 'rechazar' || tipo === 'desactivar' || tipo === 'reactivar' ? { tipo, usuario } : null;
}

export const OBR_Usuarios_CTS = async (_req: Request, res: Response) => {
  res.json({ ok: true, ...await usuariosDeNodal(db(), res.locals.usuarioId) });
};
export const CambiarUsuario_CTS = async (req: Request, res: Response) => {
  await cambiarUsuario(res.locals.usuarioId, leerUno(req.body, leerCambio));
  res.json({ ok: true });
};

function leerCambioDeSala({ tipo, nombre, admin, sala, usuario, desde, traderBps, admins }: Record<string, unknown>): CambioDeSala | null {
  const datos = texto(nombre) && nombre.length <= 60 && uuid(admin) ? { nombre, admin } : null;
  if (tipo === 'crear_sala') return datos && { tipo, ...datos };
  if (tipo === 'editar_sala') return datos && uuid(sala) ? { tipo, sala, ...datos } : null;
  if (tipo === 'eliminar_sala') return uuid(sala) ? { tipo, sala } : null;
  if (!uuid(usuario)) return null;
  if (tipo === 'mover') return sala === null || uuid(sala) ? { tipo, usuario, sala } : null;
  const partes = Array.isArray(admins) && admins.length <= 20 ? admins.map((a: { admin?: unknown; bps?: unknown } | null) => uuid(a?.admin) && porcentaje(a?.bps) && a.bps > 0 ? { admin: a.admin, bps: a.bps } : null) : [null];
  return tipo === 'reparto' && texto(desde) && /^\d{4}-(0[1-9]|1[0-2])$/.test(desde) && porcentaje(traderBps) && partes.every((p) => p !== null) ? { tipo, usuario, desde, traderBps, admins: partes } : null;
}
export const CambiarSalas_CTS = async (req: Request, res: Response) => {
  await cambiarSalas(res.locals.usuarioId, leerUno(req.body, leerCambioDeSala));
  res.json({ ok: true });
};
export const OBR_Panel_CTS = async (req: Request, res: Response) => {
  res.json({ ok: true, ...await panelDeNodal(db(), leerPeriodo(req.query.periodo)) });
};
export const OBR_MiSala_CTS = async (req: Request, res: Response) => {
  res.json({ ok: true, ...await panelDeSala(db(), res.locals.usuarioId, leerPeriodo(req.query.periodo)) });
};
export const OBR_Historial_CTS = async (_req: Request, res: Response) => {
  res.json({ ok: true, historial: await historial(db()) });
};
