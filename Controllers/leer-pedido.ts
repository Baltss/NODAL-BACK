import { ErrorApp } from '../Middlewares/errores';

export const texto = (v: unknown): v is string => typeof v === 'string' && v.length > 0 && v.length <= 200;
export const entero = (v: unknown): v is number => Number.isSafeInteger(v);
/** Una billetera o "personal"; sin nada, se asigna después. undefined: mal formado. */
export const billeteraONada = (v: unknown): string | null | undefined => v === undefined || v === null ? null : texto(v) ? v : undefined;

/** Lee `{ cambios: [...] }`, de 1 a 200; si alguno no tiene la forma esperada, se rechaza todo. */
export function leerCambios<T>(body: unknown, leer: (c: Record<string, unknown>) => T | null): T[] {
  const cambios = (body as { cambios?: unknown } | undefined)?.cambios;
  const leidos = Array.isArray(cambios) && cambios.length > 0 && cambios.length <= 200 ? cambios.map((c) => typeof c === 'object' && c !== null ? leer(c) : null) : [null];
  if (!leidos.every((c) => c !== null)) throw new ErrorApp(422, 'PEDIDO_INVALIDO', 'El cambio no tiene el formato esperado.');
  return leidos as T[];
}
