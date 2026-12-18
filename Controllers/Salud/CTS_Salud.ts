import type { Request, Response } from 'express';
import { db } from '../../DataBase/db';

// GET /health: el servidor responde y la base está accesible.
export const OBR_Salud_CTS = async (_req: Request, res: Response) => {
  await db().query('select 1');
  res.json({ ok: true });
};
