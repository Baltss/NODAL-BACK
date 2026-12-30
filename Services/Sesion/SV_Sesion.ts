import { createRemoteJWKSet, errors, jwtVerify } from 'jose';
import type pg from 'pg';
import { config } from '../../DataBase/config';
import { transaccion } from '../../DataBase/db';
import { ErrorApp } from '../../Middlewares/errores';
import { auditarAdministracion } from '../../Models/Administracion/MD_TB_Auditoria';
import { insertarSesion, pedirAcceso, usuarioDeGoogle } from '../../Models/Usuarios/MD_TB_Usuarios';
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
    if (payload.email_verified === true && typeof payload.email === 'string') return { googleId: payload.sub!, email: payload.email, nombre: typeof payload.name === 'string' && payload.name.trim() ? payload.name.trim().slice(0, 120) : payload.email };
  } catch (error) {
    if (!(error instanceof errors.JOSEError) || SIN_LLAVES.includes(error.code)) throw error;
  }
  throw new ErrorApp(401, 'GOOGLE_INVALIDO', 'Google no pudo confirmar tu cuenta. Probá entrar de nuevo.');
}

/** Entra con Google y devuelve la llave de la sesión. Quien no tiene acceso no entra: queda su pedido, para que lo apruebe un Admin Master. */
export async function entrarConGoogle(pool: pg.Pool, credencial: string, ahora = new Date()) {
  const { googleId, email, nombre } = await leerCredencial(credencial);
  const usuario = await usuarioDeGoogle(pool, googleId, email);
  if (!usuario) {
    const pedido = await transaccion(async (cliente) => {
      const p = await pedirAcceso(cliente, googleId, email, nombre);
      if (p?.nuevo) await auditarAdministracion(cliente, p.id, 'pidio_acceso', p.id, {});
      return p;
    });
    if (!pedido) throw new ErrorApp(403, 'SIN_CUENTA', `${email} ya está en NODAL con otra cuenta de Google. Entrá con esa.`);
    throw new ErrorApp(403, 'ACCESO_PENDIENTE', email);
  }
  const token = nuevoToken();
  await insertarSesion(pool, hashSecreto(token), usuario.id, new Date(ahora.getTime() + SESION_MS).toISOString());
  return token;
}
