import type { Request, Response } from 'express';
import { db } from '../../DataBase/db';
import type { CambioDeCuenta } from '../../Domain/Cuentas/revisar-cambios-de-cuenta';
import { cambiarCuentas, cuentasPropDelTitular } from '../../Services/Cuentas/SV_CuentasProp';
import { entero, leerCambios, texto } from '../leer-pedido';


/** Forma del pedido. Qué se puede cambiar lo decide el dominio. */
function leerCambio({ tipo, cuenta, clave, centavos, origen, recibidoCentavos, plan }: Record<string, unknown>): CambioDeCuenta | null {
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
  await cambiarCuentas(res.locals.usuarioId, res.locals.usuarioId, leerCambios(req.body, leerCambio));
  res.json({ ok: true });
};
