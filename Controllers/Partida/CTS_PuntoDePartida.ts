import type { Request, Response } from 'express';
import { db } from '../../DataBase/db';
import type { CuentaCargada, DatosDePartida } from '../../Domain/Contabilidad/revisar-punto-de-partida';
import { contestarRehacerPartida, corregirCuentas, cuentaParaSumar, hacerPuntoDePartida, partidaDelTitular, pedirRehacerPartida } from '../../Services/Partida/SV_PuntoDePartida';
import { ErrorApp } from '../../Middlewares/errores';
import { entero, leerUno, texto, uuid } from '../leer-pedido';

const enteroONada = (v: unknown): v is number | null => v === null || entero(v);
const numeroDeCuenta = (v: string) => v.trim().toUpperCase();

function leerAMano(v: unknown): NonNullable<CuentaCargada['aMano']> | null {
  const { saldoCentavos, identidad } = (v ?? {}) as Record<string, unknown>;
  return entero(saldoCentavos) && saldoCentavos > 0 && (identidad === null || uuid(identidad)) ? { saldoCentavos, identidad } : null;
}

function leerCuenta(v: unknown): CuentaCargada | null {
  const { cuenta, arrastreCentavos, etapa, pisoCentavos, plan, aMano } = (v ?? {}) as Record<string, unknown>;
  const deMano = aMano === null ? null : leerAMano(aMano);
  return texto(cuenta) && entero(arrastreCentavos) && enteroONada(etapa) && enteroONada(pisoCentavos) && (plan === null || plan === 'Growth' || plan === 'Pro') && (aMano === null || deMano)
    ? { cuenta: deMano ? numeroDeCuenta(cuenta) : cuenta, arrastreCentavos, etapa, pisoCentavos, plan, aMano: deMano } : null;
}

function leerCuentas({ cuentas }: Record<string, unknown>): CuentaCargada[] | null {
  const leidas = Array.isArray(cuentas) && cuentas.length <= 500 ? cuentas.map(leerCuenta) : [null];
  return leidas.every((c) => c !== null) ? leidas : null;
}

function leerPartida({ cuentas, billeteras }: Record<string, unknown>): DatosDePartida | null {
  const cargadas = leerCuentas({ cuentas });
  if (!cargadas || !Array.isArray(billeteras) || billeteras.length > 20) return null;
  const leidas = billeteras.map((b: Record<string, unknown> | null) => b && texto(b.nombre) && entero(b.saldoCentavos) ? { nombre: b.nombre, saldoCentavos: b.saldoCentavos } : null);
  return leidas.every((b) => b !== null) ? { cuentas: cargadas, billeteras: leidas } : null;
}

export const OBR_PuntoDePartida_CTS = async (_req: Request, res: Response) => {
  res.json({ ok: true, ...await partidaDelTitular(db(), res.locals.usuarioId) });
};

export const HacerPuntoDePartida_CTS = async (req: Request, res: Response) => {
  await hacerPuntoDePartida(res.locals.usuarioId, res.locals.usuarioId, leerUno(req.body, leerPartida));
  res.status(201).json({ ok: true });
};

export const OBR_CuentaParaSumar_CTS = async (req: Request, res: Response) => {
  const { numero, saldo, identidad } = req.query;
  const aMano = leerAMano({ saldoCentavos: Number(saldo), identidad: identidad || null });
  if (!texto(numero) || !aMano) throw new ErrorApp(422, 'PEDIDO_INVALIDO', 'El pedido no tiene el formato esperado.');
  res.json({ ok: true, cuenta: await cuentaParaSumar(db(), res.locals.usuarioId, numeroDeCuenta(numero), aMano) });
};

export const CorregirCuentasDePartida_CTS = async (req: Request, res: Response) => {
  await corregirCuentas(res.locals.usuarioId, res.locals.usuarioId, leerUno(req.body, leerCuentas));
  res.json({ ok: true });
};

export const PedirRehacerPartida_CTS = async (_req: Request, res: Response) => {
  await pedirRehacerPartida(res.locals.usuarioId);
  res.json({ ok: true });
};
export const ContestarRehacerPartida_CTS = async (req: Request, res: Response) => {
  const { usuario, autoriza } = leerUno(req.body, ({ usuario: u, autoriza: a }) => uuid(u) && typeof a === 'boolean' ? { usuario: u, autoriza: a } : null);
  await contestarRehacerPartida(usuario, res.locals.usuarioId, autoriza);
  res.json({ ok: true });
};
