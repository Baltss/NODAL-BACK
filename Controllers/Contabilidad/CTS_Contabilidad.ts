import type { Request, Response } from 'express';
import { db } from '../../DataBase/db';
import type { CambioDeBilleteras } from '../../Domain/Billeteras/revisar-cambios-de-billeteras';
import { cambiarBilleteras, contabilidadDelTitular } from '../../Services/Contabilidad/SV_Contabilidad';
import { leerPeriodo } from '../../Services/Operaciones/SV_Operaciones';
import { entero, leerCambios, texto } from '../leer-pedido';

/** Forma del pedido. Qué se puede cambiar lo decide el dominio. */
function leerCambio({ tipo, nombre, saldoCentavos, billetera, destino, centavos, comisionCentavos = 0, dia, nota = null, movimiento, clave }: Record<string, unknown>): CambioDeBilleteras | null {
  if (tipo === 'crear') return texto(nombre) && entero(saldoCentavos) ? { tipo, nombre, saldoCentavos } : null;
  if (tipo === 'renombrar') return texto(billetera) && texto(nombre) ? { tipo, billetera, nombre } : null;
  if (tipo === 'corregir_saldo') return texto(billetera) && entero(saldoCentavos) ? { tipo, billetera, saldoCentavos } : null;
  if (tipo === 'eliminar') return texto(billetera) ? { tipo, billetera } : null;
  if (tipo === 'aporte' || tipo === 'retiro' || tipo === 'traspaso') return texto(billetera) && entero(centavos) && entero(comisionCentavos) && texto(dia) && (nota === null || texto(nota)) && (tipo !== 'traspaso' || texto(destino))
    ? { tipo, billetera, destino: texto(destino) ? destino : null, centavos, comisionCentavos, dia, nota } : null;
  if (tipo === 'anular') return texto(movimiento) ? { tipo, movimiento } : null;
  if (tipo === 'asignar') return texto(clave) && texto(billetera) ? { tipo, clave, billetera } : null;
  return null;
}

export const OBR_Contabilidad_CTS = async (req: Request, res: Response) => {
  res.json({ ok: true, ...await contabilidadDelTitular(db(), res.locals.usuarioId, leerPeriodo(req.query.periodo)) });
};

export const CambiarBilleteras_CTS = async (req: Request, res: Response) => {
  await cambiarBilleteras(res.locals.usuarioId, res.locals.usuarioId, leerCambios(req.body, leerCambio));
  res.json({ ok: true });
};
