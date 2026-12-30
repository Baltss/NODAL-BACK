import type { Request, Response } from 'express';
import { db } from '../../DataBase/db';
import { ErrorApp } from '../../Middlewares/errores';
import { cerrarMes, cierresDeNodal, informeDelCierre, reabrirMes } from '../../Services/Cierres/SV_Cierres';
import { leerPeriodo } from '../../Services/Operaciones/SV_Operaciones';
import { leerUno, uuid } from '../leer-pedido';

export const OBR_Cierres_CTS = async (req: Request, res: Response) => {
  res.json({ ok: true, ...await cierresDeNodal(db(), req.query.periodo === undefined ? null : leerPeriodo(req.query.periodo)) });
};
export const OBR_InformeDelCierre_CTS = async (req: Request, res: Response) => {
  if (!uuid(req.params.id)) throw new ErrorApp(404, 'SIN_CIERRE', 'Ese cierre no existe.');
  res.json({ ok: true, ...await informeDelCierre(db(), req.params.id) });
};
export const CerrarMes_CTS = async (req: Request, res: Response) => {
  const { usuario, periodo } = leerUno(req.body, ({ usuario: u, periodo: p }) => uuid(u) && typeof p === 'string' ? { usuario: u, periodo: leerPeriodo(p) } : null);
  await cerrarMes(db(), usuario, res.locals.usuarioId, periodo);
  res.status(201).json({ ok: true });
};
export const ReabrirMes_CTS = async (req: Request, res: Response) => {
  const { usuario, periodo, motivo } = leerUno(req.body, ({ usuario: u, periodo: p, motivo: m }) => uuid(u) && typeof p === 'string' && typeof m === 'string' && m.length <= 500 ? { usuario: u, periodo: leerPeriodo(p), motivo: m } : null);
  await reabrirMes(usuario, res.locals.usuarioId, periodo, motivo);
  res.json({ ok: true });
};
