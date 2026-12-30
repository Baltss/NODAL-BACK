import type { Request, Response } from 'express';
import { db } from '../../DataBase/db';
import type { CambioDeUsuario } from '../../Domain/Administracion/revisar-cambio-de-usuario';
import { tokenDeSesion } from '../../Middlewares/sesion';
import { hashSecreto } from '../../Security/secretos';
import { estadoDelSegundoFactor, verificarSegundoFactor } from '../../Services/Administracion/SV_SegundoFactor';
import { cambiarUsuario, historial, usuariosDeNodal } from '../../Services/Administracion/SV_Usuarios';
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
  res.json({ ok: true, usuarios: await usuariosDeNodal(db(), res.locals.usuarioId) });
};
export const CambiarUsuario_CTS = async (req: Request, res: Response) => {
  await cambiarUsuario(res.locals.usuarioId, leerUno(req.body, leerCambio));
  res.json({ ok: true });
};
export const OBR_Historial_CTS = async (_req: Request, res: Response) => {
  res.json({ ok: true, historial: await historial(db()) });
};
