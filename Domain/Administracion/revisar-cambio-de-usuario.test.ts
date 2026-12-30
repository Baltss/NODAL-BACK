import { describe, expect, it } from 'vitest';
import { revisarCambioDeUsuario, type CambioDeUsuario, type UsuarioAdministrado } from './revisar-cambio-de-usuario';

const de = (v: Partial<UsuarioAdministrado> = {}): UsuarioAdministrado => ({ id: 'a', nombre: 'Ana', rol: 'trader', estado: 'activo', comision_bps: 4_000, ...v });
const revisar = (c: CambioDeUsuario, u: UsuarioAdministrado | undefined = de()) => revisarCambioDeUsuario(c, 'yo', u);

describe('cambios de un usuario', () => {
  it('aprobar da el acceso con el nombre y la comisión; rechazar no; ninguno sirve si ya no está pendiente', () => {
    const pide = de({ estado: 'pendiente', comision_bps: null });
    expect(revisar({ tipo: 'aprobar', usuario: 'a', nombre: ' Ana Paz ', comisionBps: 3_500 }, pide)).toEqual({ queda: de({ nombre: 'Ana Paz', comision_bps: 3_500 }) });
    expect(revisar({ tipo: 'rechazar', usuario: 'a' }, pide)).toEqual({ queda: { ...pide, estado: 'revocado' } });
    expect(revisar({ tipo: 'aprobar', usuario: 'a', nombre: '  ', comisionBps: 0 }, pide)).toHaveProperty('error');
    for (const estado of ['activo', 'revocado'] as const) for (const tipo of ['aprobar', 'rechazar'] as const) expect(revisar({ tipo, usuario: 'a', nombre: 'Ana', comisionBps: 0 }, de({ estado }))).toHaveProperty('error');
  });
  it('desactivar conserva todo lo demás, y se puede reactivar', () => {
    expect(revisar({ tipo: 'desactivar', usuario: 'a' })).toEqual({ queda: de({ estado: 'revocado' }) });
    expect(revisar({ tipo: 'reactivar', usuario: 'a' }, de({ estado: 'revocado' }))).toEqual({ queda: de() });
    expect(revisar({ tipo: 'reactivar', usuario: 'a' })).toHaveProperty('error');
    expect(revisar({ tipo: 'rol', usuario: 'a', rol: 'master' }, de({ estado: 'pendiente' }))).toHaveProperty('error');
  });
  it('nadie se saca el acceso a sí mismo, y a un Admin Master no se lo desactiva de un solo paso', () => {
    const yo = de({ id: 'yo', rol: 'master' });
    expect(revisar({ tipo: 'rol', usuario: 'yo', rol: 'trader' }, yo)).toHaveProperty('error');
    expect(revisar({ tipo: 'desactivar', usuario: 'yo' }, yo)).toHaveProperty('error');
    expect(revisar({ tipo: 'nombre', usuario: 'yo', nombre: 'Yo' }, yo)).toMatchObject({ queda: { nombre: 'Yo', rol: 'master' } });
    expect(revisar({ tipo: 'desactivar', usuario: 'a' }, de({ rol: 'master' }))).toHaveProperty('error');
    expect(revisar({ tipo: 'rol', usuario: 'a', rol: 'trader' }, de({ rol: 'master' }))).toMatchObject({ queda: { rol: 'trader', estado: 'activo' } });
    expect(revisarCambioDeUsuario({ tipo: 'desactivar', usuario: 'x' }, 'yo', undefined)).toHaveProperty('error');
  });
});
