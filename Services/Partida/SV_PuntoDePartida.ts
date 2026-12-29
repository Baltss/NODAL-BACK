import type pg from 'pg';
import { revisarCambiosDeBilleteras } from '../../Domain/Billeteras/revisar-cambios-de-billeteras';
import { revisarArrastre, revisarPuntoDePartida, type DatosDePartida } from '../../Domain/Contabilidad/revisar-punto-de-partida';
import { nombreDeEmpresa } from '../../Domain/Cuentas/clasificar-cuenta';
import type { Decision } from '../../Domain/Decisiones/aplicar-decisiones';
import { identidadDeCadaPC } from '../../Models/Identidades/MD_TB_Identidades';
import { anularDecisiones, insertarDecision } from '../../Models/Decisiones/MD_TB_Decisiones';
import { saldosDelBroker } from '../Broker/SV_Broker';
import { guardarBilleteras } from '../Contabilidad/SV_Contabilidad';
import { identidadDeCadaCuenta } from '../Cuentas/SV_Cuentas';
import { conTitularBloqueado, rechazarErrores } from '../Decisiones/SV_Decisiones';
import { titularDeHoy } from '../Titular/SV_Titular';

/** Lo que NODAL ya ve antes de arrancar: el broker y las cuentas prop vivas, que entran sin precio y con arrastre 0. */
export async function partidaDelTitular(pool: pg.Pool, usuarioId: string, ahora = new Date()) {
  const [titular, identidades] = await Promise.all([titularDeHoy(pool, usuarioId, ahora), identidadDeCadaPC(pool, usuarioId)]);
  const { estado, vistas } = titular;
  const { cuentas, saldoCentavos } = saldosDelBroker(titular);
  const identidadDe = identidadDeCadaCuenta(vistas, estado.trades, identidades);
  return {
    partidaAt: estado.partida?.at ?? null, broker: cuentas.map((c) => ({ cuenta: c.cuenta, saldoCentavos: c.saldoCentavos })), brokerCentavos: saldoCentavos,
    cuentas: estado.cuentas.filter((c) => c.estado === 'viva').map((c) => ({ cuenta: c.cuenta, identidad: identidadDe(c.cuenta), empresa: nombreDeEmpresa(c.programa.codigoEmpresa), fase: c.programa.fase, saldoCentavos: c.saldoActualCentavos }))
      .sort((a, b) => (a.identidad?.nombre ?? '').localeCompare(b.identidad?.nombre ?? '') || a.cuenta.localeCompare(b.cuenta)),
  };
}

const exigir = (r: string | Decision): Decision => { if (typeof r === 'string') rechazarErrores([r]); return r as Decision; };

/** El punto de partida y las billeteras se guardan juntos, o nada. */
export const hacerPuntoDePartida = (usuarioId: string, autorId: string, datos: DatosDePartida, ahora = new Date()) =>
  conTitularBloqueado(usuarioId, autorId, 'punto_de_partida', datos, async (cliente, titular, periodosCerrados) => {
    const { estado, contable } = titular;
    const decision = exigir(revisarPuntoDePartida(datos, { partida: estado.partida, broker: saldosDelBroker(titular).cuentas, vistas: estado.cuentas.map((c) => c.primeraVezAt) }, ahora));
    const { errores, guardar } = revisarCambiosDeBilleteras(datos.billeteras.map((b) => ({ tipo: 'crear' as const, ...b })),
      { billeteras: estado.billeteras, cargados: contable.movimientos, flujos: [], decisiones: [], partidaAt: decision.datos.at!, periodosCerrados }, ahora);
    rechazarErrores(errores);
    await insertarDecision(cliente, usuarioId, autorId, decision);
    await guardarBilleteras(cliente, usuarioId, autorId, guardar);
    return decision.clave;
  }, ahora);

export const corregirArrastre = (usuarioId: string, autorId: string, arrastreCentavos: number, ahora = new Date()) =>
  conTitularBloqueado(usuarioId, autorId, 'corregir_arrastre', { arrastreCentavos }, async (cliente, { estado }, cerrados) => {
    const decision = exigir(revisarArrastre(arrastreCentavos, estado.partida, cerrados.size > 0));
    await anularDecisiones(cliente, usuarioId, [decision.clave]);
    await insertarDecision(cliente, usuarioId, autorId, decision);
    return decision.clave;
  }, ahora);
