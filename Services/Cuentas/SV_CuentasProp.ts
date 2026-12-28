import type pg from 'pg';
import { nombreDeEmpresa } from '../../Domain/Cuentas/clasificar-cuenta';
import type { VidaDeCuenta } from '../../Domain/Cuentas/armar-cuentas-prop';
import { revisarCambiosDeCuenta, type CambioDeCuenta } from '../../Domain/Cuentas/revisar-cambios-de-cuenta';
import { cierreDe } from '../../Domain/Cobertura/conciliar-a-mano';
import { claves } from '../../Domain/Incidencias/claves';
import { transaccion } from '../../DataBase/db';
import { ErrorApp } from '../../Middlewares/errores';
import { periodosCerrados } from '../../Models/Cierres/MD_TB_Cierres';
import { anularDecisiones, decisionesVigentes, insertarDecision } from '../../Models/Decisiones/MD_TB_Decisiones';
import { identidadDeCadaPC } from '../../Models/Identidades/MD_TB_Identidades';
import { eventosDeUsuario } from '../../Models/Ninja/MD_TB_NinjaEventos';
import { vistasDeCuentas } from '../../Models/Ninja/MD_TB_NinjaInventarios';
import { armarEstadoDelTitular } from '../Titular/SV_Titular';
import { identidadDeCadaCuenta } from './SV_Cuentas';

// shortcut: lee toda la historia del titular, igual que Operaciones; se resuelve junto con esa.
const DESDE = '2000-01-01T00:00:00Z';
const centavos = (valor: number | null) => valor === null ? null : Math.round(valor * 100);

async function cargar(cliente: pg.Pool | pg.PoolClient, usuarioId: string, ahora: Date) {
  // En fila y no en paralelo: dentro de la transacción hay una sola conexión.
  const decisiones = await decisionesVigentes(cliente, usuarioId);
  const filas = await eventosDeUsuario(cliente, usuarioId, DESDE);
  const vistas = await vistasDeCuentas(cliente, usuarioId, DESDE);
  const estado = armarEstadoDelTitular(filas, vistas, decisiones, ahora);
  const compradas = new Set(estado.realizado.cadenas.filter((c) => !c.heredada).map((c) => c.cuentas[0]));
  return { decisiones, vistas, estado, compradas };
}

type Movimiento = {
  at: string; tipo: 'compra' | 'trade' | 'payout' | 'quema'; detalle: string | null;
  /** Lo que ganó o perdió la cuenta prop. */
  resultadoCentavos: number | null;
  /** Lo que sumó o restó al arrastre: precio, parte del broker o payout recibido. */
  arrastreCentavos: number | null;
  saldoCentavos: number | null;
};

/** Todo lo que muestra la página Cuentas prop: cada cuenta con su piso, su arrastre y su historia, y los payouts. */
export async function cuentasPropDelTitular(pool: pg.Pool, usuarioId: string, ahora = new Date()) {
  const [{ decisiones, vistas, estado, compradas }, identidades] = await Promise.all([cargar(pool, usuarioId, ahora), identidadDeCadaPC(pool, usuarioId)]);
  const { cuentas, realizado, partida } = estado;
  const identidadDe = identidadDeCadaCuenta(vistas, estado.trades, identidades);
  const decision = new Map(decisiones.map((d) => [d.clave, d]));
  const cuenta = (at: string) => partida === null || at > partida.at;

  const movimientos = new Map<string, Movimiento[]>(cuentas.map((c) => [c.cuenta, []]));
  const anotar = (numero: string, m: Movimiento) => { if (cuenta(m.at)) movimientos.get(numero)?.push(m); };
  const conciliados = new Set(estado.coberturas.filter((c) => c.estado === 'ready').flatMap((c) => c.props));
  for (const c of estado.coberturas.filter((x) => x.estado === 'ready')) for (const linea of c.reparto) {
    const t = c.props.find((p) => p.accountName === linea.cuenta) ?? null;
    anotar(linea.cuenta, { at: cierreDe(c.broker), tipo: 'trade', detalle: t && `${t.direccion ?? ''} ${t.quantity} ${t.instrumentos.join(' + ')}`.trim(), resultadoCentavos: centavos(t?.resultado ?? null), arrastreCentavos: linea.centavos, saldoCentavos: centavos(t?.saldoFinal ?? null) });
  }
  for (const t of estado.trades) if (t.rol === 'prop' && t.estado === 'closed' && !conciliados.has(t) && !estado.eliminados.has(t))
    anotar(t.accountName, { at: cierreDe(t), tipo: 'trade', detalle: `${t.direccion ?? ''} ${t.quantity} ${t.instrumentos.join(' + ')}`.trim(), resultadoCentavos: centavos(t.resultado), arrastreCentavos: 0, saldoCentavos: centavos(t.saldoFinal) });

  const payouts = estado.payouts.filter((p) => cuenta(p.at)).map((p) => {
    const d = decision.get(claves.payout(p));
    const recibidoCentavos = d?.solucion === 'confirmar_payout' ? d.datos.recibidoCentavos ?? p.montoCentavos : null;
    if (recibidoCentavos !== null) anotar(p.cuenta, { at: p.at, tipo: 'payout', detalle: null, resultadoCentavos: -p.montoCentavos, arrastreCentavos: recibidoCentavos, saldoCentavos: null });
    return { clave: claves.payout(p), cuenta: p.cuenta, identidad: identidadDe(p.cuenta), at: p.at, salioCentavos: p.montoCentavos, recibidoCentavos, diasGanadores: p.diasGanadores, cumpleRegla: p.cumpleRegla,
      estado: d?.solucion === 'confirmar_payout' ? 'registrado' as const : d?.solucion === 'no_es_payout' ? 'descartado' as const : 'pendiente' as const };
  }).sort((a, b) => b.at.localeCompare(a.at) || a.cuenta.localeCompare(b.cuenta));

  /** Arrastre abierto de la cadena; si se quemó, con cuánto cerró. Se muestra en su última cuenta. */
  const arrastre = new Map(realizado.cadenas.map((c) => [c.cuentas.at(-1)!, c.cerrada
    ? realizado.eventos.find((e) => e.cadena === c.cuentas[0] && e.tipo === 'quema')?.centavos ?? 0 : c.acumuladoCentavos]));
  const sinPrecio = new Set(realizado.cadenas.filter((c) => c.sinPrecio).map((c) => c.cuentas[0]));
  const precioDe = (v: VidaDeCuenta) => {
    const d = decision.get(claves.precio(v.cuenta));
    return d?.solucion === 'cargar_precio' ? { centavos: d.datos.precioCentavos!, origen: d.datos.origenFondos! } : null;
  };

  return {
    partidaAt: partida?.at ?? null, arrastreHeredadoCentavos: realizado.arrastrePendienteCentavos,
    cuentas: cuentas.map((v) => {
      const precio = precioDe(v);
      if (precio) anotar(v.cuenta, { at: v.primeraVezAt, tipo: 'compra', detalle: null, resultadoCentavos: null, arrastreCentavos: -precio.centavos, saldoCentavos: v.saldoInicialCentavos });
      if (v.quemadaAt) anotar(v.cuenta, { at: v.quemadaAt, tipo: 'quema', detalle: null, resultadoCentavos: null, arrastreCentavos: null, saldoCentavos: null });
      return {
        cuenta: v.cuenta, empresa: nombreDeEmpresa(v.programa.codigoEmpresa), plan: v.programa.producto, fase: v.programa.fase, tamanoCentavos: v.saldoInicialCentavos,
        diasOperados: v.diasOperados, identidad: identidadDe(v.cuenta), estado: v.estado, desde: v.primeraVezAt, cerradaAt: v.quemadaAt ?? (v.estado === 'viva' ? null : v.ultimaVezAt),
        saldoCentavos: v.saldoActualCentavos, pisoCentavos: v.pisoCentavos, faltaConfirmar: v.estado === 'viva' ? v.faltaConfirmar : null,
        vieneDe: v.vieneDe, pasoA: v.pasoA, arrastreCentavos: arrastre.get(v.cuenta) ?? null,
        llevaPrecio: compradas.has(v.cuenta), faltaPrecio: sinPrecio.has(v.cuenta), precio, quemadaAMano: decision.get(claves.quema(v.cuenta))?.clave ?? null,
        // Lo último arriba; en un mismo instante, la quema después del trade que la causó.
        movimientos: movimientos.get(v.cuenta)!.sort((a, b) => b.at.localeCompare(a.at) || Number(b.tipo === 'quema') - Number(a.tipo === 'quema')),
      };
    }),
    payouts,
  };
}

/** Guarda los cambios juntos, todos o ninguno, con el titular bloqueado: dos a la vez no se pisan. */
export async function cambiarCuentas(usuarioId: string, autorId: string, cambios: readonly CambioDeCuenta[], ahora = new Date()) {
  await transaccion(async (cliente) => {
    await cliente.query('select 1 from usuarios where id = $1 for no key update', [usuarioId]);
    const { decisiones, estado, compradas } = await cargar(cliente, usuarioId, ahora);
    const r = revisarCambiosDeCuenta(cambios, { cuentas: estado.cuentas, payouts: estado.payouts, compradas, decisiones, periodosCerrados: await periodosCerrados(cliente, usuarioId) }, ahora);
    if (r.errores.length) throw new ErrorApp(422, 'CAMBIO_INVALIDO', r.errores.length > 1 ? `${r.errores[0]} (Y ${r.errores.length - 1} más.)` : r.errores[0]);
    await anularDecisiones(cliente, usuarioId, r.anular);
    for (const d of r.decisiones) await insertarDecision(cliente, usuarioId, autorId, d);
    await cliente.query(`insert into auditoria (usuario_id, accion, objetivo, datos) values ($1, 'cambio_de_cuentas', $2, $3)`, [autorId, r.anular[0], JSON.stringify({ titular: usuarioId, cambios })]);
  });
}
