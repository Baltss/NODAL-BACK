import { describe, expect, it, vi } from 'vitest';
import type { Request, Response } from 'express';
import { ErrorApp, manejarErrores } from './errores';

const respuesta = () => {
  const res = { status: vi.fn(), json: vi.fn() };
  res.status.mockReturnValue(res);
  return res;
};

describe('manejarErrores', () => {
  it('devuelve el error de negocio con su código y mensaje', () => {
    const res = respuesta();
    manejarErrores(new ErrorApp(409, 'PERIODO_CERRADO', 'El período está cerrado'), {} as Request, res as unknown as Response, vi.fn());
    expect(res.status).toHaveBeenCalledWith(409);
    expect(res.json).toHaveBeenCalledWith({ ok: false, code: 'PERIODO_CERRADO', mensaje: 'El período está cerrado' });
  });

  it('oculta el detalle de un error inesperado', () => {
    const res = respuesta();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    manejarErrores(new Error('detalle interno'), {} as Request, res as unknown as Response, vi.fn());
    expect(res.status).toHaveBeenCalledWith(500);
    expect(res.json).toHaveBeenCalledWith({ ok: false, code: 'INTERNO', mensaje: 'Error interno del servidor' });
  });
});
