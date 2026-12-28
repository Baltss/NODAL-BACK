import type { Request, Response } from 'express';
import { db } from '../../DataBase/db';
import type { CambioDeCuenta } from '../../Domain/Cuentas/revisar-cambios-de-cuenta';
import { ErrorApp } from '../../Middlewares/errores';
import { cambiarCuentas, cuentasPropDelTitular } from '../../Services/Cuentas/SV_CuentasProp';

const texto = (v: unknown): v is string => typeof v === 'string' && v.length > 0 && v.length <= 200;
const entero = (v: unknown): v is number => Number.isSafeInteger(v);

/** Forma del pedido. Qué se puede cambiar lo decide el dominio. */
function leerCambio(c: Record<string, unknown> | null): CambioDeCuenta | null {
  const { tipo, cuenta, clave, centavos, origen, recibidoCentavos, plan } = c ?? {};
  if (tipo === 'precio') return texto(cuenta) && entero(centavos) && (origen === 'aporte_trader' || origen === 'saldo_generado') ? { tipo, cuenta, centavos, origen } : null;
  if (tipo === 'payout') return texto(clave) && entero(recibidoCentavos) ? { tipo, clave, recibidoCentavos } : null;
  if (tipo === 'no_es_payout' || tipo === 'deshacer') return texto(clave) ? { tipo, clave } : null;
  if (tipo === 'plan') return texto(cuenta) && (plan === 'Growth' || plan === 'Pro') ? { tipo, cuenta, plan } : null;
  if (tipo === 'piso') return texto(cuenta) && entero(centavos) ? { tipo, cuenta, centavos } : null;
  if (tipo === 'quemada') return texto(cuenta) ? { tipo, cuenta } : null;
  return null;
}

export const OBR_Cuentas_CTS = async (_req: Request, res: Response) => {
  res.json({ ok: true, ...await cuentasPropDelTitular(db(), res.locals.usuarioId) });
};

export const CambiarCuentas_CTS = async (req: Request, res: Response) => {
  const pedidos: unknown = req.body?.cambios;
  const cambios = Array.isArray(pedidos) && pedidos.length > 0 && pedidos.length <= 200 ? pedidos.map((c) => leerCambio(typeof c === 'object' ? c : null)) : [null];
  if (!cambios.every((c) => c !== null)) throw new ErrorApp(422, 'PEDIDO_INVALIDO', 'El cambio no tiene el formato esperado.');
  await cambiarCuentas(res.locals.usuarioId, res.locals.usuarioId, cambios);
  res.json({ ok: true });
};
