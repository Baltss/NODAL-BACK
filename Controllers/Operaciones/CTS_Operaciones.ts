import type { Request, Response } from 'express';
import { db } from '../../DataBase/db';
import type { Cambio } from '../../Domain/Cobertura/revisar-cambio';
import { ErrorApp } from '../../Middlewares/errores';
import { cambiarOperaciones, leerPeriodo, operacionesDelTitular, type PedidoDeCambio } from '../../Services/Operaciones/SV_Operaciones';

const esObjeto = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const textos = (v: unknown): v is string[] => Array.isArray(v) && v.length <= 200 && v.every((x) => typeof x === 'string' && x.length <= 200);
const entero = (v: unknown): v is number => Number.isSafeInteger(v);

/** Forma del pedido. Las reglas (qué se puede conciliar con qué) las decide el dominio. */
function leerCambio(c: unknown): Cambio | null {
  if (!esObjeto(c)) return null;
  if (c.tipo === 'conciliar') {
    const { brokers, props, cuentas, resultadoCentavos, reparto, reemplaza } = c;
    if (!textos(brokers) || !textos(props) || !textos(cuentas) || !(resultadoCentavos === null || entero(resultadoCentavos)) || !(reemplaza === null || typeof reemplaza === 'string')) return null;
    const lineas = reparto === null ? null : Array.isArray(reparto) && reparto.length <= 200 && reparto.every((l) => esObjeto(l) && typeof l.cuenta === 'string' && entero(l.centavos))
      ? reparto.map((l) => ({ cuenta: l.cuenta as string, centavos: l.centavos as number })) : undefined;
    return lineas === undefined ? null : { tipo: 'conciliar', brokers, props, cuentas, resultadoCentavos, reparto: lineas, reemplaza };
  }
  if (c.tipo === 'eliminar') return textos(c.trades) ? { tipo: 'eliminar', trades: c.trades } : null;
  if (c.tipo === 'cerrar') return typeof c.trade === 'string' && entero(c.resultadoCentavos) ? { tipo: 'cerrar', trade: c.trade, resultadoCentavos: c.resultadoCentavos } : null;
  if (c.tipo === 'deshacer') return typeof c.clave === 'string' ? { tipo: 'deshacer', clave: c.clave } : null;
  return null;
}

function leerPedido(body: unknown): PedidoDeCambio {
  const cambio = esObjeto(body) ? leerCambio(body.cambio) : null;
  if (!esObjeto(body) || !cambio || typeof body.motivo !== 'string' || body.motivo.length > 500 || !textos(body.confirmados) || typeof body.aplicar !== 'boolean')
    throw new ErrorApp(422, 'PEDIDO_INVALIDO', 'El cambio no tiene el formato esperado.');
  return { cambio, motivo: body.motivo, confirmados: body.confirmados, aplicar: body.aplicar };
}

export const OBR_Operaciones_CTS = async (req: Request, res: Response) => {
  res.json({ ok: true, ...await operacionesDelTitular(db(), res.locals.usuarioId, leerPeriodo(req.query.periodo)) });
};

export const CambiarOperaciones_CTS = async (req: Request, res: Response) => {
  res.json({ ok: true, ...await cambiarOperaciones(res.locals.usuarioId, res.locals.usuarioId, leerPedido(req.body)) });
};
