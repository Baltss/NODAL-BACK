import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

/** Versión del instalador publicado en private/downloads. Subirla junto con el .exe nuevo: el conector solo actualiza a una versión mayor. */
export const VERSION_CONECTOR = '0.19';
const INSTALADOR = join(process.cwd(), 'private', 'downloads', 'NODAL-Conector-V2.exe');

let instalador: Promise<Buffer | null> | null = null;
export const leerInstalador = () => (instalador ??= readFile(INSTALADOR).catch(() => null));

/** Versión y huella que el conector verifica antes de correr el instalador que descarga. */
export async function ofertaDeActualizacion() {
  const exe = await leerInstalador();
  return exe && { latestVersion: VERSION_CONECTOR, sha256: createHash('sha256').update(exe).digest('hex').toUpperCase() };
}
