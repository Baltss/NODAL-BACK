import { ErrorApp } from '../Middlewares/errores';

export const texto = (v: unknown): v is string => typeof v === 'string' && v.length > 0 && v.length <= 200;
export const uuid = (v: unknown): v is string => typeof v === 'string' && /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(v);
export const entero = (v: unknown): v is number => Number.isSafeInteger(v);
/** Una billetera o "personal"; sin nada, se asigna después. undefined: mal formado. */
export const billeteraONada = (v: unknown): string | null | undefined => v === undefined || v === null ? null : texto(v) ? v : undefined;

const invalido = () => new ErrorApp(422, 'PEDIDO_INVALIDO', 'El cambio no tiene el formato esperado.');

/** Lee un pedido con un solo objeto. */
export function leerUno<T>(body: unknown, leer: (c: Record<string, unknown>) => T | null): T {
  const leido = typeof body === 'object' && body !== null ? leer(body as Record<string, unknown>) : null;
  if (leido === null) throw invalido();
  return leido;
}

/** Para quién es un instalador: una identidad, o null si es la PC del trader. */
export const leerIdentidad = (body: unknown) => leerUno(body, ({ identidad: i }) => i === null || uuid(i) ? { identidad: i } : null).identidad;

/** Lee `{ cambios: [...] }`, de 1 a `tope`; si alguno no tiene la forma esperada, se rechaza todo. */
export function leerCambios<T>(body: unknown, leer: (c: Record<string, unknown>) => T | null, tope = 200): T[] {
  const cambios = (body as { cambios?: unknown } | undefined)?.cambios;
  const leidos = Array.isArray(cambios) && cambios.length > 0 && cambios.length <= tope ? cambios.map((c) => typeof c === 'object' && c !== null ? leer(c) : null) : [null];
  if (!leidos.every((c) => c !== null)) throw invalido();
  return leidos as T[];
}
