import type pg from 'pg';
import { transaccion } from '../../DataBase/db';
import { ErrorApp } from '../../Middlewares/errores';
import { anotarAcierto, anotarFalla, insertarSegundoFactor, segundoFactorDe } from '../../Models/Administracion/MD_TB_SegundosFactores';
import type { Sesion } from '../../Models/Usuarios/MD_TB_Usuarios';
import { nuevoSecretoTotp, verificarTotp } from '../../Security/totp';

/** Pasado este tiempo Administración vuelve a pedir el código, aunque la sesión siga abierta. */
const VALE_MS = 12 * 60 * 60 * 1000;
export const segundoFactorVigente = (s: Sesion, ahora = new Date()) => s.segundo_factor_at !== null && ahora.getTime() - s.segundo_factor_at.getTime() < VALE_MS;

/** Qué le falta para entrar a Administración. Si nunca lo activó, viene la clave para cargarla en el celular. */
export async function estadoDelSegundoFactor(pool: pg.Pool, sesion: Sesion) {
  if (segundoFactorVigente(sesion)) return { verificado: true };
  const previo = await segundoFactorDe(pool, sesion.id);
  if (previo?.activado_at) return { verificado: false };
  if (!previo) await insertarSegundoFactor(pool, sesion.id, nuevoSecretoTotp());
  const { secreto } = previo ?? (await segundoFactorDe(pool, sesion.id))!;
  return { verificado: false, activar: { secreto, enlace: `otpauth://totp/NODAL:${encodeURIComponent(sesion.email)}?secret=${secreto}&issuer=NODAL` } };
}

/** Comprueba el código y abre Administración en esta sesión. El primero, además, activa el segundo factor. */
export async function verificarSegundoFactor(usuarioId: string, tokenHash: string, codigo: string, ahora = new Date()) {
  // Una falla también se guarda: el error se avisa recién después de confirmar la transacción.
  const error = await transaccion(async (cliente) => {
    const factor = await segundoFactorDe(cliente, usuarioId);
    if (!factor) return new ErrorApp(409, 'SIN_ACTIVAR', 'Recargá la página para activar el código.');
    if (factor.bloqueado_hasta && factor.bloqueado_hasta > ahora) return new ErrorApp(429, 'BLOQUEADO', 'Fueron muchos intentos. Esperá 15 minutos y probá de nuevo.');
    const paso = verificarTotp(factor.secreto, codigo, factor.ultimo_paso, ahora);
    if (paso !== null) { await anotarAcierto(cliente, usuarioId, tokenHash, paso); return null; }
    await anotarFalla(cliente, usuarioId);
    return new ErrorApp(422, 'CODIGO_INVALIDO', 'Ese código no es correcto o ya se usó. Esperá el siguiente y probá de nuevo.');
  });
  if (error) throw error;
}
