import type { Request, Response } from 'express';
import { db } from '../../DataBase/db';
import { bearer, conectorSeguro, responderConector } from '../../Middlewares/conector';
import { codigoParaInstalar } from '../../Services/Identidades/SV_Identidades';
import { mimicalDelTitular, paqueteDeMimical, permisoDeMimical, vincularMimical } from '../../Services/Mimical/SV_Mimical';
import { leerIdentidad, uuid } from '../leer-pedido';

const cuerpo = (req: Request) => (req.body && typeof req.body === 'object' ? req.body as Record<string, unknown> : {});

export const OBR_Mimical_CTS = async (_req: Request, res: Response) => {
  res.json({ ok: true, ...await mimicalDelTitular(db(), res.locals.usuarioId) });
};

/** Código de un solo uso: sirve para bajar Mimical y para vincularlo. */
export const CrearCodigoDeMimical_CTS = async (req: Request, res: Response) => {
  res.set('Cache-Control', 'no-store').status(201).json({ ok: true, codigo: await codigoParaInstalar(db(), res.locals.usuarioId, leerIdentidad(req.body), 'mimical') });
};

/** Sin sesión: el enlace se abre en la PC de la identidad. El código es la autorización. */
export const DescargarMimical_CTS = async (req: Request<{ codigo: string }>, res: Response) => {
  const paquete = await paqueteDeMimical(db(), req.params.codigo);
  res.set({ 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'X-Robots-Tag': 'noindex' });
  if (!paquete) { res.status(404).type('text').send('Este enlace venció o ya se usó. Pedí uno nuevo en NODAL, en Configuración.'); return; }
  res.set({ 'Content-Type': 'application/zip', 'Content-Disposition': `attachment; filename="${paquete.nombre}"` }).send(paquete.zip);
};

// Contrato de Mimical (mismas rutas y respuestas que la app actual).

export const VincularMimical_CTS = conectorSeguro(async (req: Request, res: Response) => {
  const { activationScope: alcance, code, installationKey, mimicalVersion } = cuerpo(req);
  if ((alcance !== 'personal' && alcance !== 'identity') || typeof code !== 'string' || !uuid(installationKey) || typeof mimicalVersion !== 'string') return responderConector(res, 422, { error: 'Datos incompletos.' });
  const vinculo = await vincularMimical(code, alcance, installationKey, mimicalVersion);
  if (!vinculo) return responderConector(res, 401, { error: 'El código es inválido, venció o ya fue utilizado.' });
  responderConector(res, 201, vinculo);
});

export const ValidarMimical_CTS = conectorSeguro(async (req: Request, res: Response) => {
  const { installationKey, mimicalVersion } = cuerpo(req);
  if (!uuid(installationKey)) return responderConector(res, 422, { error: 'Datos incompletos.' });
  const permiso = await permisoDeMimical(db(), bearer(req), installationKey, mimicalVersion);
  if (!permiso) return responderConector(res, 401, { allowNewCycles: false, error: 'MIMICAL no está autorizado.' });
  responderConector(res, 200, permiso);
});
