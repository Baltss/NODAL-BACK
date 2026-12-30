import { periodoDe } from '../Periodos/periodo';
import type { Acuerdo } from './acuerdo';

export type Miembro = Readonly<{ id: string; nombre: string; estado: 'pendiente' | 'activo' | 'revocado'; sala_id: string | null }>;
export type Sala = Readonly<{ id: string; nombre: string; admin_id: string }>;
export type Estructura = Readonly<{ usuarios: readonly Miembro[]; salas: readonly Sala[] }>;

export type CambioDeSala =
  | Readonly<{ tipo: 'crear_sala'; nombre: string; admin: string }>
  | Readonly<{ tipo: 'editar_sala'; sala: string; nombre: string; admin: string }>
  | Readonly<{ tipo: 'eliminar_sala'; sala: string }>
  /** sala null: directo con NODAL. Si administra una sala, se mueve con él. */
  | Readonly<{ tipo: 'mover'; usuario: string; sala: string | null }>
  | Readonly<{ tipo: 'reparto'; usuario: string } & Acuerdo>;

export type Guardado = Readonly<{
  /** Sala que queda con estos datos; id null: nueva. */
  sala?: Readonly<{ id: string | null; nombre: string; admin_id: string }>;
  eliminar?: string;
  mover?: Readonly<{ usuario: string; sala: string | null }>;
  acuerdo?: Readonly<{ usuario: string } & Acuerdo>;
}>;

/** Los admins que tiene arriba, del más cercano al más lejano. */
export function adminsDeArriba(usuarioId: string, { usuarios, salas }: Estructura): string[] {
  const arriba: string[] = [];
  let sala = usuarios.find((u) => u.id === usuarioId)?.sala_id ?? null;
  while (sala) {
    const admin = salas.find((s) => s.id === sala)!.admin_id;
    if (arriba.includes(admin)) break;
    arriba.push(admin);
    sala = usuarios.find((u) => u.id === admin)!.sala_id;
  }
  return arriba;
}

const siguiente = (periodo: string) => { const [a, m] = periodo.split('-').map(Number); return m === 12 ? `${a + 1}-01` : `${a}-${String(m + 1).padStart(2, '0')}`; };

/** Qué hay que guardar, o por qué no se puede. */
export function revisarCambioDeSala(cambio: CambioDeSala, estructura: Estructura, cerrados: ReadonlySet<string>, ahora: Date): { error: string } | Guardado {
  const { usuarios, salas } = estructura;
  const viejo = { error: 'Eso cambió recién. Actualizá la página.' };
  const de = (id: string) => usuarios.find((u) => u.id === id);

  if (cambio.tipo === 'crear_sala' || cambio.tipo === 'editar_sala') {
    const actual = cambio.tipo === 'editar_sala' ? salas.find((s) => s.id === cambio.sala) : null;
    const [nombre, admin] = [cambio.nombre.trim(), de(cambio.admin)];
    if (actual === undefined || !admin) return viejo;
    if (!nombre) return { error: 'Poné un nombre.' };
    if (salas.some((s) => s !== actual && s.nombre.toLowerCase() === nombre.toLowerCase())) return { error: `Ya hay una sala que se llama ${nombre}.` };
    if (admin.estado !== 'activo') return { error: `${admin.nombre} no tiene acceso a NODAL.` };
    const otra = salas.find((s) => s !== actual && s.admin_id === admin.id);
    if (otra) return { error: `${admin.nombre} ya administra ${otra.nombre}.` };
    // Quien pasa a administrarla ocupa el lugar del anterior: la sala no se mueve de donde estaba.
    return { sala: { id: actual?.id ?? null, nombre, admin_id: admin.id }, ...(actual && actual.admin_id !== admin.id && { mover: { usuario: admin.id, sala: de(actual.admin_id)!.sala_id } }) };
  }

  if (cambio.tipo === 'eliminar_sala') {
    const sala = salas.find((s) => s.id === cambio.sala);
    if (!sala) return viejo;
    const quedan = usuarios.filter((u) => u.sala_id === sala.id && u.estado === 'activo').length;
    return quedan ? { error: `${sala.nombre} todavía tiene ${quedan === 1 ? 'una persona' : `${quedan} personas`}. Primero pasalas a otra sala.` } : { eliminar: sala.id };
  }

  const usuario = de(cambio.usuario);
  if (!usuario) return viejo;
  if (usuario.estado !== 'activo') return { error: `${usuario.nombre} no tiene acceso a NODAL.` };

  if (cambio.tipo === 'mover') {
    const destino = cambio.sala === null ? null : salas.find((s) => s.id === cambio.sala);
    if (destino === undefined) return viejo;
    if (destino && (destino.admin_id === usuario.id || adminsDeArriba(destino.admin_id, estructura).includes(usuario.id)))
      return { error: `${destino.nombre} depende de ${usuario.nombre}: no puede quedar adentro.` };
    return { mover: { usuario: usuario.id, sala: cambio.sala } };
  }

  const { desde, traderBps, admins } = cambio;
  if (cerrados.has(desde) || [...cerrados].some((p) => p > desde)) return { error: 'Ese mes ya está cerrado: elegí uno posterior.' };
  if (desde > siguiente(periodoDe(ahora))) return { error: 'Se puede cargar hasta el mes que viene.' };
  if (traderBps + admins.reduce((t, a) => t + a.bps, 0) > 10_000) return { error: 'El reparto pasa del 100%.' };
  if (new Set(admins.map((a) => a.admin)).size !== admins.length) return viejo;
  const arriba = adminsDeArriba(usuario.id, estructura);
  const ajeno = admins.find((a) => !arriba.includes(a.admin));
  if (ajeno) return { error: `${de(ajeno.admin)?.nombre ?? 'Uno de los admins'} no está arriba de ${usuario.nombre}.` };
  return { acuerdo: { usuario: usuario.id, desde, traderBps, admins } };
}
