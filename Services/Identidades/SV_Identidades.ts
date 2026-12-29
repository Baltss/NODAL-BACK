import type pg from 'pg';
import { estadoDeConectores } from '../../Domain/Conectores/estado-de-conectores';
import { errorDeIdentidad, type CambioDeIdentidad } from '../../Domain/Identidades/revisar-cambios-de-identidades';
import { ErrorApp } from '../../Middlewares/errores';
import { codigoVigente, instalacionesDeUsuario, revocarConectoresDeIdentidad } from '../../Models/Conector/MD_TB_Conectores';
import { darDeBajaIdentidad, identidadDeCadaPC, identidadesActivas, insertarIdentidad, renombrarIdentidad } from '../../Models/Identidades/MD_TB_Identidades';
import { hashSecreto } from '../../Security/secretos';
import { crearCodigoDeEnlace, normalizarCodigo } from '../Conector/SV_Conector';
import { leerInstalador, VERSION_CONECTOR } from '../Conector/SV_Actualizacion';
import { identidadDeCadaCuenta } from '../Cuentas/SV_Cuentas';
import { conTitularBloqueado, rechazarErrores } from '../Decisiones/SV_Decisiones';
import { titularDeHoy, type Titular } from '../Titular/SV_Titular';

/** Cuentas vivas de cada identidad; '' son las propias. */
function cuentasVivas({ estado, vistas }: Titular, identidades: Awaited<ReturnType<typeof identidadDeCadaPC>>) {
  const identidadDe = identidadDeCadaCuenta(vistas, estado.trades, identidades);
  const vivas = new Map<string, number>();
  for (const c of estado.cuentas) if (c.estado === 'viva') { const id = identidadDe(c.cuenta)?.id ?? ''; vivas.set(id, (vivas.get(id) ?? 0) + 1); }
  return vivas;
}

/** El trader y sus identidades, cada uno con sus PCs y sus cuentas vivas. */
export async function identidadesDelTitular(pool: pg.Pool, usuarioId: string, ahora = new Date()) {
  const [titular, activas, instalaciones, porPC] = await Promise.all([titularDeHoy(pool, usuarioId, ahora), identidadesActivas(pool, usuarioId), instalacionesDeUsuario(pool, usuarioId), identidadDeCadaPC(pool, usuarioId)]);
  const vivas = cuentasVivas(titular, porPC);
  const conectores = estadoDeConectores(instalaciones, VERSION_CONECTOR, ahora);
  return {
    partidaAt: titular.estado.partida?.at ?? null,
    personas: [null, ...activas].map((identidad) => ({ identidad, cuentasVivas: vivas.get(identidad?.id ?? '') ?? 0,
      conectores: conectores.filter((c) => (c.identidad?.id ?? null) === (identidad?.id ?? null)).map(({ id, enLinea, ultimaSenalAt, version, desactualizado }) => ({ id, enLinea, ultimaSenalAt, version, desactualizado })) })),
  };
}

export const cambiarIdentidad = (usuarioId: string, autorId: string, cambio: CambioDeIdentidad, ahora = new Date()) =>
  conTitularBloqueado(usuarioId, autorId, 'cambio_de_identidad', cambio, async (cliente, titular) => {
    const error = errorDeIdentidad(cambio, await identidadesActivas(cliente, usuarioId), cuentasVivas(titular, await identidadDeCadaPC(cliente, usuarioId)));
    if (error) rechazarErrores([error]);
    if (cambio.tipo === 'crear') return insertarIdentidad(cliente, usuarioId, cambio.nombre.trim());
    if (cambio.tipo === 'renombrar') await renombrarIdentidad(cliente, cambio.identidad, cambio.nombre.trim());
    else {
      await darDeBajaIdentidad(cliente, cambio.identidad);
      await revocarConectoresDeIdentidad(cliente, cambio.identidad);
    }
    return cambio.identidad;
  }, ahora);

/** Un código nuevo para la PC del trader o de una de sus identidades. */
export async function codigoParaInstalar(pool: pg.Pool, usuarioId: string, identidadId: string | null, ahora = new Date()) {
  if (identidadId !== null && !(await identidadesActivas(pool, usuarioId)).some((i) => i.id === identidadId)) throw new ErrorApp(422, 'IDENTIDAD_INVALIDA', 'Esa identidad ya no existe. Actualizá la página.');
  return crearCodigoDeEnlace(pool, usuarioId, identidadId, ahora);
}

/** El instalador para un código que todavía sirve. Bajarlo no lo gasta: se usa recién al instalar. null si venció, se usó o no existe. */
export async function instaladorPara(pool: pg.Pool, codigo: string) {
  const limpio = normalizarCodigo(codigo);
  const exe = limpio.length === 8 && await codigoVigente(pool, hashSecreto(limpio)) ? await leerInstalador() : null;
  return exe && { exe, nombre: `NODAL-Conector-V2-ENLACE-${limpio}.exe` };
}
