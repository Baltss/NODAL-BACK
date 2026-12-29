import type { Request, Response } from 'express';
import { db } from '../../DataBase/db';
import { inicioDelTitular } from '../../Services/Inicio/SV_Inicio';

export const OBR_Inicio_CTS = async (_req: Request, res: Response) => {
  res.json({ ok: true, ...await inicioDelTitular(db(), res.locals.usuarioId) });
};
