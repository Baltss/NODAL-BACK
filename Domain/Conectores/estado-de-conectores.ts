/** Una instalación del conector, tal como está guardada. */
export type Instalacion = Readonly<{ id: string; identidad: Readonly<{ id: string; nombre: string; color: string | null; estado: string }> | null; version: string | null; ultimaSenalAt: string | null; creadoAt: string }>;

/** El conector da señal cada 15 segundos: con dos minutos sin ninguna, NinjaTrader está cerrado o sin internet. */
const SIN_SENAL_MS = 120_000;
export const conSenal = (ultimaSenalAt: string | null, ahora: Date) => ultimaSenalAt !== null && ahora.getTime() - Date.parse(ultimaSenalAt) <= SIN_SENAL_MS;

const enPausa = (c: Pick<Instalacion, 'identidad'>) => c.identidad !== null && c.identidad.estado !== 'activa';

/**
 * Las PCs que mandan datos. Reinstalar el conector crea otra instalación: de cada identidad vale la última que
 * dio señal, y las demás solo si también están en línea.
 */
export function estadoDeConectores(instalaciones: readonly Instalacion[], versionActual: string, ahora: Date) {
  const visto = (i: Instalacion) => i.ultimaSenalAt ?? i.creadoAt;
  const yaEsta = new Set<string>();
  return [...instalaciones].sort((a, b) => visto(b).localeCompare(visto(a))).flatMap((i) => {
    const enLinea = conSenal(i.ultimaSenalAt, ahora);
    const de = i.identidad?.id ?? '';
    if (yaEsta.has(de) && !enLinea) return [];
    yaEsta.add(de);
    return [{ id: i.id, identidad: i.identidad, enLinea, ultimaSenalAt: i.ultimaSenalAt, version: i.version, desactualizado: i.version !== null && i.version !== versionActual }];
  }).sort((a, b) => Number(enPausa(a)) - Number(enPausa(b)) || (a.identidad?.nombre ?? '').localeCompare(b.identidad?.nombre ?? ''));
}
