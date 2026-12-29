import type { Request, Response } from 'express';
import { db } from '../../DataBase/db';
import type { DatosDePartida } from '../../Domain/Contabilidad/revisar-punto-de-partida';
import { corregirArrastre, hacerPuntoDePartida, partidaDelTitular } from '../../Services/Partida/SV_PuntoDePartida';
import { entero, leerUno, texto } from '../leer-pedido';

function leerPartida({ arrastreCentavos, billeteras }: Record<string, unknown>): DatosDePartida | null {
  if (!entero(arrastreCentavos) || !Array.isArray(billeteras) || billeteras.length > 20) return null;
  const leidas = billeteras.map((b: Record<string, unknown> | null) => b && texto(b.nombre) && entero(b.saldoCentavos) ? { nombre: b.nombre, saldoCentavos: b.saldoCentavos } : null);
  return leidas.every((b) => b !== null) ? { arrastreCentavos, billeteras: leidas } : null;
}

export const OBR_PuntoDePartida_CTS = async (_req: Request, res: Response) => {
  res.json({ ok: true, ...await partidaDelTitular(db(), res.locals.usuarioId) });
};

export const HacerPuntoDePartida_CTS = async (req: Request, res: Response) => {
  await hacerPuntoDePartida(res.locals.usuarioId, res.locals.usuarioId, leerUno(req.body, leerPartida));
  res.status(201).json({ ok: true });
};

export const CorregirArrastre_CTS = async (req: Request, res: Response) => {
  const { arrastreCentavos } = leerUno(req.body, ({ arrastreCentavos: a }) => entero(a) ? { arrastreCentavos: a } : null);
  await corregirArrastre(res.locals.usuarioId, res.locals.usuarioId, arrastreCentavos);
  res.json({ ok: true });
};
