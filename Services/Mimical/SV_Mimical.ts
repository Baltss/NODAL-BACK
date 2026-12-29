import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type pg from 'pg';
import { transaccion } from '../../DataBase/db';
import { noSeOpera } from '../../Domain/Identidades/revisar-cambios-de-identidades';
import { canjearCodigo, codigoVigente } from '../../Models/Conector/MD_TB_Conectores';
import { identidadesActivas } from '../../Models/Identidades/MD_TB_Identidades';
import { duenioDeMimical, insertarMimical, mimicalDeUsuario, validarMimical } from '../../Models/Mimical/MD_TB_Mimical';
import { hashSecreto, nuevoToken } from '../../Security/secretos';
import { normalizarCodigo, versionLimpia } from '../Conector/SV_Conector';

/** Versión de los paquetes publicados en private/downloads. Se arman con scripts/mimical-retarget de NODAL-APP: solo cambia la dirección del servidor. */
export const VERSION_MIMICAL = '1.1.0.27';

/** El programa compilado para el trader no acepta el código de una identidad, ni al revés. */
export type AlcanceDeMimical = 'personal' | 'identity';
const alcanceDe = (identidadId: string | null): AlcanceDeMimical => identidadId ? 'identity' : 'personal';

/** Quién tiene Mimical vinculado. Las identidades que no se operan más no aparecen. */
export async function mimicalDelTitular(pool: pg.Pool, usuarioId: string) {
  const [identidades, instalaciones] = await Promise.all([identidadesActivas(pool, usuarioId), mimicalDeUsuario(pool, usuarioId)]);
  return {
    version: VERSION_MIMICAL,
    personas: [null, ...identidades.filter((i) => !noSeOpera(i.estado))].map((identidad) => {
      const m = instalaciones.find((x) => x.identidad_id === (identidad?.id ?? null));
      return { identidad, mimical: m ? { version: m.version, ultimaSenalAt: m.ultima_senal_at.toISOString(), desactualizado: m.version !== VERSION_MIMICAL } : null };
    }),
  };
}

class PaqueteEquivocado extends Error {}

/** Mimical canjea el código que escribió el trader. null: no sirve. */
export async function vincularMimical(codigo: string, alcance: AlcanceDeMimical, clave: string, version: string) {
  const limpio = normalizarCodigo(codigo);
  const v = versionLimpia(version);
  if (limpio.length !== 8 || !v) return null;
  const token = nuevoToken();
  return transaccion(async (cliente) => {
    const duenio = await canjearCodigo(cliente, hashSecreto(limpio), 'mimical');
    if (!duenio) return null;
    // Deshace el canje: el código sigue sirviendo para el paquete correcto.
    if (alcanceDe(duenio.identidad_id) !== alcance) throw new PaqueteEquivocado();
    const installationId = await insertarMimical(cliente, { usuarioId: duenio.usuario_id, identidadId: duenio.identidad_id, clave, tokenHash: hashSecreto(token), version: v });
    return { installationId, installationToken: token, ownerLabel: (await duenioDeMimical(cliente, duenio.usuario_id, duenio.identidad_id)).nombre };
  }).catch((e) => { if (e instanceof PaqueteEquivocado) return null; throw e; });
}

/** Mimical pregunta cada minuto si puede empezar un ciclo nuevo; uno ya empezado lo termina igual. null: no está vinculado. */
export async function permisoDeMimical(pool: pg.Pool, token: string | null, clave: string, version: unknown) {
  if (!token || token.length > 256) return null;
  const m = await validarMimical(pool, hashSecreto(token), clave, versionLimpia(version));
  if (!m) return null;
  const { nombre, activo } = await duenioDeMimical(pool, m.usuario_id, m.identidad_id);
  return { allowNewCycles: activo, ownerLabel: nombre };
}

/** El paquete para un código que todavía sirve. Bajarlo no lo gasta. null si venció, se usó o no existe. */
export async function paqueteDeMimical(pool: pg.Pool, codigo: string) {
  const vigente = await codigoVigente(pool, hashSecreto(normalizarCodigo(codigo)), 'mimical');
  if (!vigente) return null;
  const alcance = alcanceDe(vigente.identidad_id);
  return { zip: await readFile(join(process.cwd(), 'private', 'downloads', `MIMICAL-${VERSION_MIMICAL}-${alcance}.zip`)),
    nombre: `MIMICAL-${VERSION_MIMICAL}-${alcance === 'identity' ? 'Identidad-' : ''}NodalBots.zip` };
}
