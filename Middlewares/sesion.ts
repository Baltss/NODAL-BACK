import type { NextFunction, Request, Response } from 'express';
import { db } from '../DataBase/db';
import { segundoFactorVigente } from '../Services/Administracion/SV_SegundoFactor';
import { usuarioDeSesion, type Sesion } from '../Models/Usuarios/MD_TB_Usuarios';
import { hashSecreto } from '../Security/secretos';
import { ErrorApp } from './errores';

/** Cookie que JavaScript no puede leer y que otros sitios no pueden hacer enviar. */
export const COOKIE_DE_SESION = '__Host-nodal';
export const tokenDeSesion = (req: Request) => req.headers.cookie?.split('; ').find((c) => c.startsWith(`${COOKIE_DE_SESION}=`))?.slice(COOKIE_DE_SESION.length + 1) ?? null;

export async function usuarioDelPedido(req: Request) {
  const token = tokenDeSesion(req);
  return token ? usuarioDeSesion(db(), hashSecreto(token)) : null;
}

/** Rutas de la aplicación: solo con la sesión iniciada. Cada uno ve y cambia lo suyo. */
export async function exigirSesion(req: Request, res: Response, next: NextFunction) {
  const usuario = await usuarioDelPedido(req);
  if (!usuario) throw new ErrorApp(401, 'SIN_SESION', 'Tu sesión terminó. Entrá de nuevo.');
  res.locals.sesion = usuario;
  res.locals.usuarioId = usuario.id;
  next();
}

/** Después de exigirSesion. */
export function exigirMaster(_req: Request, res: Response, next: NextFunction) {
  if ((res.locals.sesion as Sesion).rol !== 'master') throw new ErrorApp(403, 'SIN_PERMISO', 'Esto es solo para Admin Master.');
  next();
}
export function exigirSegundoFactor(_req: Request, res: Response, next: NextFunction) {
  if (!segundoFactorVigente(res.locals.sesion)) throw new ErrorApp(403, 'FALTA_SEGUNDO_FACTOR', 'Poné el código de tu celular para seguir.');
  next();
}
