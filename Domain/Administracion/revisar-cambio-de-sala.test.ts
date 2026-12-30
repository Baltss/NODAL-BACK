import { describe, expect, it } from 'vitest';
import { adminsDeArriba, revisarCambioDeSala, type CambioDeSala, type Estructura, type Miembro } from './revisar-cambio-de-sala';

const persona = (id: string, sala_id: string | null, estado: Miembro['estado'] = 'activo'): Miembro => ({ id, nombre: id, estado, sala_id });
// NODAL → Norte (alfred) → Sur (juana) → javier. En Norte también está pedro.
const E: Estructura = { usuarios: [persona('alfred', null), persona('juana', 'N'), persona('pedro', 'N'), persona('javier', 'S'), persona('baja', 'S', 'revocado'), persona('libre', null)],
  salas: [{ id: 'N', nombre: 'Norte', admin_id: 'alfred' }, { id: 'S', nombre: 'Sur', admin_id: 'juana' }] };
const revisar = (c: CambioDeSala, e = E, cerrados: string[] = []) => revisarCambioDeSala(c, e, new Set(cerrados), new Date('2026-12-30T15:00:00Z'));
const error = (...a: Parameters<typeof revisar>) => { const r = revisar(...a); return 'error' in r ? r.error : null; };
const reparto = (usuario: string, v: object = {}) => ({ tipo: 'reparto' as const, usuario, desde: '2026-12', traderBps: 5_000, admins: [], ...v });

describe('salas', () => {
  it('la cadena de admins sale de dónde está cada uno', () => {
    expect(['javier', 'pedro', 'juana', 'alfred', 'libre'].map((u) => adminsDeArriba(u, E))).toEqual([['juana', 'alfred'], ['alfred'], ['alfred'], [], []]);
  });

  it('crear: hace falta un nombre libre y alguien con acceso que no administre otra', () => {
    expect(revisar({ tipo: 'crear_sala', nombre: ' Este ', admin: 'pedro' })).toEqual({ sala: { id: null, nombre: 'Este', admin_id: 'pedro' } });
    expect(error({ tipo: 'crear_sala', nombre: 'norte', admin: 'pedro' })).toMatch(/Ya hay una sala/);
    expect(error({ tipo: 'crear_sala', nombre: ' ', admin: 'pedro' })).toMatch(/nombre/);
    expect(error({ tipo: 'crear_sala', nombre: 'Este', admin: 'juana' })).toMatch(/ya administra Sur/);
    expect(error({ tipo: 'crear_sala', nombre: 'Este', admin: 'baja' })).toMatch(/no tiene acceso/);
  });

  it('cambiar de admin deja la sala donde estaba, aunque el nuevo sea alguien de adentro', () => {
    expect(revisar({ tipo: 'editar_sala', sala: 'N', nombre: 'Norte 2', admin: 'alfred' })).toEqual({ sala: { id: 'N', nombre: 'Norte 2', admin_id: 'alfred' } });
    expect(revisar({ tipo: 'editar_sala', sala: 'N', nombre: 'Norte', admin: 'pedro' })).toMatchObject({ sala: { admin_id: 'pedro' }, mover: { usuario: 'pedro', sala: null } });
    expect(revisar({ tipo: 'editar_sala', sala: 'S', nombre: 'Sur', admin: 'javier' })).toMatchObject({ sala: { admin_id: 'javier' }, mover: { usuario: 'javier', sala: 'N' } });
  });

  it('una sala con gente no se elimina; los que ya no tienen acceso no cuentan', () => {
    expect(error({ tipo: 'eliminar_sala', sala: 'N' })).toMatch(/2 personas/);
    expect(error({ tipo: 'eliminar_sala', sala: 'S' })).toMatch(/una persona/);
    expect(revisar({ tipo: 'eliminar_sala', sala: 'S' }, { ...E, usuarios: E.usuarios.filter((u) => u.id !== 'javier') })).toEqual({ eliminar: 'S' });
  });

  it('nadie queda adentro de una sala que depende de él', () => {
    expect(revisar({ tipo: 'mover', usuario: 'javier', sala: null })).toEqual({ mover: { usuario: 'javier', sala: null } });
    expect(revisar({ tipo: 'mover', usuario: 'juana', sala: null })).toEqual({ mover: { usuario: 'juana', sala: null } });
    for (const sala of ['N', 'S']) expect(error({ tipo: 'mover', usuario: 'alfred', sala })).toMatch(/no puede quedar adentro/);
    expect(error({ tipo: 'mover', usuario: 'javier', sala: 'X' })).toMatch(/Actualizá/);
  });

  it('reparto: solo admins de arriba, hasta 100%, y nunca en un mes cerrado', () => {
    const admins = [{ admin: 'juana', bps: 2_500 }, { admin: 'alfred', bps: 1_250 }];
    expect(revisar(reparto('javier', { admins }))).toEqual({ acuerdo: { usuario: 'javier', desde: '2026-12', traderBps: 5_000, admins } });
    expect(error(reparto('pedro', { admins }))).toMatch(/juana no está arriba de pedro/);
    expect(error(reparto('javier', { traderBps: 9_000, admins }))).toMatch(/100%/);
    expect(error(reparto('javier'), E, ['2026-12'])).toMatch(/ya está cerrado/);
    expect(error(reparto('javier', { desde: '2026-11' }), E, ['2026-12'])).toMatch(/ya está cerrado/);
    expect(error(reparto('javier', { desde: '2027-01' }), E, ['2026-12'])).toBeNull();
    expect(error(reparto('javier', { desde: '2027-02' }))).toMatch(/hasta el mes que viene/);
  });
});
