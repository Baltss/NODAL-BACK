import type { Request, Response } from 'express';
import { db } from '../../DataBase/db';
import type { CambioDeIdentidad } from '../../Domain/Identidades/revisar-cambios-de-identidades';
import { ESTADOS_DE_IDENTIDAD } from '../../Models/Identidades/MD_TB_Identidades';
import { cambiarIdentidad, codigoParaInstalar, identidadesDelTitular, instaladorPara } from '../../Services/Identidades/SV_Identidades';
import { leerCambios, leerUno, texto, uuid } from '../leer-pedido';

function leerCambio({ tipo, identidad, nombre, estado }: Record<string, unknown>): CambioDeIdentidad | null {
  const corto = texto(nombre) && nombre.length <= 60;
  if (tipo === 'crear') return corto ? { tipo, nombre } : null;
  if (tipo === 'renombrar') return uuid(identidad) && corto ? { tipo, identidad, nombre } : null;
  const nuevo = ESTADOS_DE_IDENTIDAD.find((e) => e === estado);
  if (tipo === 'estado') return uuid(identidad) && nuevo ? { tipo, identidad, estado: nuevo } : null;
  if (tipo === 'eliminar') return uuid(identidad) ? { tipo, identidad } : null;
  return null;
}

export const OBR_Identidades_CTS = async (_req: Request, res: Response) => {
  res.json({ ok: true, ...await identidadesDelTitular(db(), res.locals.usuarioId) });
};

export const CambiarIdentidades_CTS = async (req: Request, res: Response) => {
  for (const cambio of leerCambios(req.body, leerCambio, 1)) await cambiarIdentidad(res.locals.usuarioId, res.locals.usuarioId, cambio);
  res.json({ ok: true });
};

/** Código para instalar el conector en una PC: con él se arma el enlace de descarga. */
export const CrearInstalador_CTS = async (req: Request, res: Response) => {
  const { identidad } = leerUno(req.body, ({ identidad: i }) => i === null || uuid(i) ? { identidad: i } : null);
  res.set('Cache-Control', 'no-store').status(201).json({ ok: true, codigo: await codigoParaInstalar(db(), res.locals.usuarioId, identidad) });
};

/** Sin sesión: el enlace se abre en la PC de la identidad, que no tiene la cuenta del trader. El código es la autorización. */
export const DescargarInstalador_CTS = async (req: Request<{ codigo: string }>, res: Response) => {
  const instalador = await instaladorPara(db(), req.params.codigo);
  res.set({ 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'X-Robots-Tag': 'noindex' });
  if (!instalador) { res.status(404).type('text').send('Este enlace venció o ya se usó. Pedí uno nuevo en NODAL, en Identidades.'); return; }
  res.set({ 'Content-Type': 'application/vnd.microsoft.portable-executable', 'Content-Disposition': `attachment; filename="${instalador.nombre}"` }).send(instalador.exe);
};
