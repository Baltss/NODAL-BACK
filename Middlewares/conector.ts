import type { NextFunction, Request, Response } from 'express';
import { db } from '../DataBase/db';
import { autenticarConector } from '../Services/Conector/SV_Conector';

/** El conector habla su propio contrato: `{ error }` y sin caché. */
export function responderConector(res: Response, status: number, cuerpo: object) {
  res.set('Cache-Control', 'no-store, max-age=0');
  if (status === 503) res.set('Retry-After', '15');
  res.status(status).json(cuerpo);
}

export const bearer = (req: Request) => req.headers.authorization?.startsWith('Bearer ') ? req.headers.authorization.slice(7).trim() || null : null;

/**
 * Envuelve un manejador del conector: si falla la base, responde 503 para que el conector
 * conserve sus datos y reintente, nunca un error que lo haga desvincularse.
 */
export const conectorSeguro = (fn: (req: Request, res: Response) => Promise<void>) => async (req: Request, res: Response) => {
  try { await fn(req, res); } catch (error) {
    console.error('NODAL_CONECTOR_NO_DISPONIBLE', { ruta: req.path, error: (error as Error).message });
    responderConector(res, 503, { error: 'NODAL no pudo procesar el pedido. Se reintentará sin borrar la vinculación.' });
  }
};

export async function exigirConector(req: Request, res: Response, next: NextFunction) {
  let conector;
  try { conector = await autenticarConector(db(), bearer(req)); } catch (error) {
    console.error('NODAL_CONECTOR_NO_DISPONIBLE', { ruta: req.path, error: (error as Error).message });
    return responderConector(res, 503, { error: 'NODAL no pudo verificar la conexión. Se reintentará sin borrar la vinculación.' });
  }
  if (!conector) return responderConector(res, 401, { error: 'El conector no está autorizado.' });
  res.locals.conector = conector;
  next();
}
