import type { Request, Response } from 'express';
import { db } from '../../DataBase/db';
import type { CambioDeBroker } from '../../Domain/Dinero/revisar-cambios-de-broker';
import { brokerDelTitular, cambiarBroker } from '../../Services/Broker/SV_Broker';
import { leerPeriodo } from '../../Services/Operaciones/SV_Operaciones';
import { billeteraONada, leerCambios, entero, texto } from '../leer-pedido';

/** Forma del pedido. Qué se puede cambiar lo decide el dominio. */
function leerCambio({ tipo, clave, cuenta, dineroCentavos, comisionCentavos = 0, billetera, es }: Record<string, unknown>): CambioDeBroker | null {
  const de = billeteraONada(billetera);
  if (tipo === 'dinero') return texto(clave) && entero(dineroCentavos) && entero(comisionCentavos) && de !== undefined ? { tipo, clave, dineroCentavos, comisionCentavos, billetera: de } : null;
  if (tipo === 'tipo_de_cuenta') return texto(cuenta) && (es === 'broker' || es === 'prop') ? { tipo, cuenta, es } : null;
  if (tipo === 'deshacer') return texto(clave) ? { tipo, clave } : null;
  return null;
}

export const OBR_Broker_CTS = async (req: Request, res: Response) => {
  res.json({ ok: true, ...await brokerDelTitular(db(), res.locals.usuarioId, leerPeriodo(req.query.periodo)) });
};

export const CambiarBroker_CTS = async (req: Request, res: Response) => {
  await cambiarBroker(res.locals.usuarioId, res.locals.usuarioId, leerCambios(req.body, leerCambio));
  res.json({ ok: true });
};
