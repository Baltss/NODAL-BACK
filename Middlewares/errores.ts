import type { NextFunction, Request, Response } from 'express';

/** Error esperado de negocio: el mensaje se muestra tal cual al usuario. */
export class ErrorApp extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    mensaje: string
  ) {
    super(mensaje);
  }
}

// Express 5 exige los 4 parámetros para reconocerlo como manejador de errores.
// eslint-disable-next-line @typescript-eslint/no-unused-vars
export const manejarErrores = (error: unknown, _req: Request, res: Response, _next: NextFunction) => {
  if (error instanceof ErrorApp) {
    res.status(error.status).json({ ok: false, code: error.code, mensaje: error.message });
    return;
  }
  console.error(error);
  res.status(500).json({ ok: false, code: 'INTERNO', mensaje: 'Error interno del servidor' });
};
