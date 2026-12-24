import type pg from 'pg';
import type { Cobertura, TradeClasificado } from '../../Domain/Cobertura/emparejar-broker-y-props';
import { coberturasDeUsuario } from '../Coberturas/SV_Coberturas';

type Linea = { clave: string; texto: string };

const ESPERA_MS = 15_000;
const VENTANA_MS = 36 * 60 * 60 * 1000;
const hora = (iso: string | null) => iso
  ? new Date(iso).toLocaleString('es-AR', { timeZone: 'America/Argentina/Buenos_Aires', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' })
  : '-';
const pesos = (centavos: number) => (centavos / 100).toFixed(2);
const ESTADO = { ready: 'CONCILIADO', unmatched: 'SIN COBERTURA', conflict: 'EN CONFLICTO' } as const;

/** Una línea por trade, con lo que hace falta para seguir la conciliación de un vistazo. */
export function lineasDeConciliacion(datos: Readonly<{
  coberturas: readonly Cobertura[]; propsSinBroker: readonly (readonly TradeClasificado[])[]; abiertos: readonly TradeClasificado[];
}>): Linea[] {
  const cobertura = (c: Cobertura): Linea => ({
    clave: `cob:${c.broker.accountName}@${c.broker.abiertoAt}`,
    texto: [`CONCILIACION ${ESTADO[c.estado]}`, `${hora(c.broker.abiertoAt)} a ${hora(c.broker.planoAt)}`,
      `broker ${c.broker.accountName} ${c.broker.direccion ?? ''} ${c.broker.quantity} ${c.broker.instrumentos.join('+')}`.trim(),
      `resultado ${pesos(c.resultadoBrokerEnCentavos)}`,
      c.reparto.length ? `props ${c.reparto.map((l) => `${l.cuenta} ${pesos(l.centavos)}`).join(', ')}` : 'sin props',
      ...(c.copiador.length ? [`+${c.copiador.length} orden(es) del copiador`] : []), ...(c.manual ? ['a mano'] : [])].join(' | ')
  });
  return [
    ...datos.coberturas.map(cobertura),
    ...datos.propsSinBroker.map((g): Linea => ({
      clave: `props:${g[0].accountName}@${g[0].abiertoAt}`,
      texto: ['CONCILIACION PROPS SIN BROKER', hora(g[0].abiertoAt), `${g[0].direccion ?? ''} ${g.length} cuenta(s): ${g.map((p) => p.accountName).join(', ')}`.trim()].join(' | ')
    })),
    ...datos.abiertos.map((t): Linea => ({
      clave: `abierto:${t.accountName}@${t.abiertoAt}`,
      texto: ['TRADE ABIERTO', `desde ${hora(t.abiertoAt)}`, `${t.rol} ${t.accountName}`, t.estado === 'settling' ? 'asentándose' : 'en curso'].join(' | ')
    }))
  ];
}

/** Lo que es nuevo o cambió desde la última impresión. */
export function cambiosDeConciliacion(previas: ReadonlyMap<string, string>, lineas: readonly Linea[]): Linea[] {
  return lineas.filter((l) => previas.get(l.clave) !== l.texto);
}

const impreso = new Map<string, Map<string, string>>();
const programado = new Set<string>();

/**
 * El conector informó actividad de trading: en unos segundos (cuando llegó el saldo de cierre)
 * imprime en la consola cómo quedaron las conciliaciones recientes del titular. Una sola por espera.
 */
export function avisarActividad(pool: pg.Pool, usuarioId: string) {
  if (programado.has(usuarioId)) return;
  programado.add(usuarioId);
  setTimeout(() => {
    programado.delete(usuarioId);
    imprimirConciliaciones(pool, usuarioId).catch((e) => console.error('CONCILIACION_LOG_ERROR', usuarioId, (e as Error).message));
  }, ESPERA_MS).unref();
}

async function imprimirConciliaciones(pool: pg.Pool, usuarioId: string) {
  const email = (await pool.query<{ email: string }>('select email from usuarios where id = $1', [usuarioId])).rows[0]?.email ?? usuarioId;
  const datos = await coberturasDeUsuario(pool, usuarioId, new Date(Date.now() - VENTANA_MS).toISOString());
  const previas = impreso.get(usuarioId) ?? new Map<string, string>();
  for (const l of cambiosDeConciliacion(previas, lineasDeConciliacion(datos))) console.log(`${email} | ${l.texto}`);
  impreso.set(usuarioId, new Map(lineasDeConciliacion(datos).map((l) => [l.clave, l.texto])));
}
