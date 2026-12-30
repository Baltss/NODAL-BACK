import type { CookieOptions, Request, Response } from 'express';
import { db } from '../../DataBase/db';
import { ErrorApp } from '../../Middlewares/errores';
import { COOKIE_DE_SESION, tokenDeSesion, usuarioDelPedido } from '../../Middlewares/sesion';
import { borrarSesion, type Sesion, usuarioDeSesion } from '../../Models/Usuarios/MD_TB_Usuarios';
import { entrarConGoogle, SESION_MS } from '../../Services/Sesion/SV_Sesion';
import { hashSecreto } from '../../Security/secretos';

const COOKIE: CookieOptions = { httpOnly: true, secure: true, sameSite: 'strict', path: '/' };
const publico = ({ nombre, email, rol, sala }: Omit<Sesion, 'segundo_factor_at'>) => ({ nombre, email, rol, sala });

/** Quién está adentro; null si nadie. */
export const OBR_Sesion_CTS = async (req: Request, res: Response) => {
  const usuario = await usuarioDelPedido(req);
  res.json({ ok: true, usuario: usuario && publico(usuario) });
};

export const Entrar_CTS = async (req: Request, res: Response) => {
  const credencial: unknown = req.body?.credencial;
  if (typeof credencial !== 'string' || credencial.length > 5000) throw new ErrorApp(422, 'PEDIDO_INVALIDO', 'Falta la credencial de Google.');
  const token = await entrarConGoogle(db(), credencial);
  res.cookie(COOKIE_DE_SESION, token, { ...COOKIE, maxAge: SESION_MS });
  res.json({ ok: true, usuario: publico((await usuarioDeSesion(db(), hashSecreto(token)))!) });
};

export const Salir_CTS = async (req: Request, res: Response) => {
  const token = tokenDeSesion(req);
  if (token) await borrarSesion(db(), hashSecreto(token));
  res.clearCookie(COOKIE_DE_SESION, COOKIE);
  res.json({ ok: true });
};
