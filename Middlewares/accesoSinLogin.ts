import { createHash, timingSafeEqual } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import { db } from '../DataBase/db';
import { ErrorApp } from './errores';

const huella = (texto: string) => createHash('sha256').update(texto).digest();

/**
 * shortcut: acceso de un solo titular (TITULAR_SIN_LOGIN) con una clave compartida (CLAVE_SIN_LOGIN),
 * mientras se arma el frontend. Se reemplaza por el login en T16b. Sin las dos variables, no entra nadie:
 * el backend es público y estas rutas leen y cambian la contabilidad.
 */
export async function accesoSinLogin(req: Request, res: Response, next: NextFunction) {
  const { TITULAR_SIN_LOGIN: email, CLAVE_SIN_LOGIN: clave } = process.env;
  if (!email || !clave || !timingSafeEqual(huella(req.get('x-nodal-clave') ?? ''), huella(clave)))
    throw new ErrorApp(401, 'SIN_ACCESO', 'No tenés acceso. Revisá la clave en el archivo .env del frontend.');
  const { rows } = await db().query<{ id: string }>('select id from usuarios where lower(email) = lower($1)', [email]);
  if (!rows[0]) throw new ErrorApp(401, 'SIN_ACCESO', 'El titular configurado no existe.');
  res.locals.usuarioId = rows[0].id;
  next();
}
