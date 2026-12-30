import type { NextFunction, Request, Response } from 'express';
import { db } from '../DataBase/db';
import { segundoFactorVigente } from '../Services/Administracion/SV_SegundoFactor';
import { auditarAdministracion } from '../Models/Administracion/MD_TB_Auditoria';
import { existeUsuario, usuarioDeSesion, type Sesion } from '../Models/Usuarios/MD_TB_Usuarios';
import { hashSecreto } from '../Security/secretos';
import { uuid } from '../Controllers/leer-pedido';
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
/** Cada cuánto vuelve a quedar en el historial que alguien sigue mirando. */
const MIRADA_MS = 60 * 60 * 1000;
const miradas = new Map<string, number>();

/**
 * Después de exigirSesion, en las rutas de la aplicación. Un Admin Master puede ver la de otro usuario, con
 * los mismos datos que ve él: solo leer, y queda en el historial.
 */
export async function verComoTrader(req: Request, res: Response, next: NextFunction) {
  const trader = req.get('x-nodal-ver');
  if (trader === undefined) return next();
  exigirMaster(req, res, () => {});
  exigirSegundoFactor(req, res, () => {});
  if (req.method !== 'GET') throw new ErrorApp(403, 'SOLO_LECTURA', 'Estás viendo la aplicación de otra persona: no se puede cambiar nada.');
  if (!uuid(trader) || !await existeUsuario(db(), trader)) throw new ErrorApp(404, 'SIN_USUARIO', 'Ese usuario no existe.');
  const mirada = `${res.locals.usuarioId} ${trader}`;
  if (Date.now() - (miradas.get(mirada) ?? 0) > MIRADA_MS) {
    miradas.set(mirada, Date.now());
    await auditarAdministracion(db(), res.locals.usuarioId, 'ver', trader, {});
  }
  res.locals.usuarioId = trader;
  next();
}

export function exigirSegundoFactor(_req: Request, res: Response, next: NextFunction) {
  if (!segundoFactorVigente(res.locals.sesion)) throw new ErrorApp(403, 'FALTA_SEGUNDO_FACTOR', 'Poné el código de tu celular para seguir.');
  next();
}
