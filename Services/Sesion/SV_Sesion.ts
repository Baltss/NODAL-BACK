import { createRemoteJWKSet, errors, jwtVerify } from 'jose';
import type pg from 'pg';
import { config } from '../../DataBase/config';
import { ErrorApp } from '../../Middlewares/errores';
import { insertarSesion, usuarioDeGoogle } from '../../Models/Usuarios/MD_TB_Usuarios';
import { hashSecreto, nuevoToken } from '../../Security/secretos';

export const SESION_MS = 30 * 24 * 60 * 60 * 1000;
const llavesDeGoogle = createRemoteJWKSet(new URL('https://www.googleapis.com/oauth2/v3/certs'));
/** Fallas para bajar las llaves de Google: el problema no es la credencial. */
const SIN_LLAVES = ['ERR_JWKS_TIMEOUT', 'ERR_JOSE_GENERIC'];

/** Comprueba que la credencial la firmó Google, para esta aplicación, y que el correo está verificado. */
async function leerCredencial(credencial: string) {
  try {
    const { payload } = await jwtVerify(credencial, llavesDeGoogle, {
      issuer: ['https://accounts.google.com', 'accounts.google.com'], audience: config.googleClientId(), algorithms: ['RS256'], requiredClaims: ['exp', 'sub'] });
    if (payload.email_verified === true && typeof payload.email === 'string') return { googleId: payload.sub!, email: payload.email };
  } catch (error) {
    if (!(error instanceof errors.JOSEError) || SIN_LLAVES.includes(error.code)) throw error;
  }
  throw new ErrorApp(401, 'GOOGLE_INVALIDO', 'Google no pudo confirmar tu cuenta. Probá entrar de nuevo.');
}

/** Entra con Google. Solo quien ya tiene usuario activo: entrar no crea cuentas. */
export async function entrarConGoogle(pool: pg.Pool, credencial: string, ahora = new Date()) {
  const { googleId, email } = await leerCredencial(credencial);
  const usuario = await usuarioDeGoogle(pool, googleId, email);
  if (!usuario) throw new ErrorApp(403, 'SIN_CUENTA', `${email} no tiene acceso a NODAL. Entrá con otra cuenta o pedí que te habiliten.`);
  const token = nuevoToken();
  await insertarSesion(pool, hashSecreto(token), usuario.id, new Date(ahora.getTime() + SESION_MS).toISOString());
  return { usuario, token };
}
