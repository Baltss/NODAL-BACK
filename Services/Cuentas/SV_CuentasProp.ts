import type pg from 'pg';
import { nombreDeEmpresa } from '../../Domain/Cuentas/clasificar-cuenta';
import { cerradaDesde, finDeLaCuenta, type VidaDeCuenta } from '../../Domain/Cuentas/armar-cuentas-prop';
import { ES_CIERRE } from '../../Domain/Contabilidad/ganancia-realizada';
import { revisarCambiosDeCuenta, type CambioDeCuenta } from '../../Domain/Cuentas/revisar-cambios-de-cuenta';
import { cierreDe } from '../../Domain/Cobertura/conciliar-a-mano';
import { claves } from '../../Domain/Incidencias/claves';
import { identidadDeCadaPC } from '../../Models/Identidades/MD_TB_Identidades';
import { billeterasParaElegir } from '../Broker/SV_Broker';
import { guardarCambios } from '../Decisiones/SV_Decisiones';
import { pasarIdentidadesALive } from '../Identidades/SV_Identidades';
import { titularDeHoy, type Titular } from '../Titular/SV_Titular';
import { identidadDeCadaCuenta } from './SV_Cuentas';

const centavos = (valor: number | null) => valor === null ? null : Math.round(valor * 100);
/** Primera cuenta de las cadenas que cumplen algo: compradas, sin precio, sin origen. */
const cadenasQue = ({ estado }: Titular, son: 'comprada' | 'sinPrecio' | 'sinOrigen') => new Set(estado.realizado.cadenas.filter((c) => c[son]).map((c) => c.cuentas[0]));

type Movimiento = {
  at: string; tipo: 'compra' | 'trade' | 'payout' | 'quema' | 'pase_a_live'; detalle: string | null;
  /** Lo que ganó o perdió la cuenta prop. */
  resultadoCentavos: number | null;
  /** Lo que sumó o restó al arrastre: precio, parte del broker o payout recibido. */
  arrastreCentavos: number | null;
  saldoCentavos: number | null;
};

/** Todo lo que muestra la página Cuentas prop: cada cuenta con su piso, su arrastre y su historia, y los payouts. */
export async function cuentasPropDelTitular(pool: pg.Pool, usuarioId: string, ahora = new Date()) {
  const [titular, identidades] = await Promise.all([titularDeHoy(pool, usuarioId, ahora), identidadDeCadaPC(pool, usuarioId)]);
  const { decisiones, vistas, estado } = titular;
  const [compradas, sinPrecio, sinOrigen] = [cadenasQue(titular, 'comprada'), cadenasQue(titular, 'sinPrecio'), cadenasQue(titular, 'sinOrigen')];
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
    const recibidoCentavos = d?.solucion === 'confirmar_payout' || d?.solucion === 'payout_manual' ? d.datos.recibidoCentavos ?? p.montoCentavos : null;
    if (recibidoCentavos !== null) anotar(p.cuenta, { at: p.at, tipo: 'payout', detalle: null, resultadoCentavos: p.manual ? null : -p.montoCentavos, arrastreCentavos: recibidoCentavos, saldoCentavos: null });
    return { clave: claves.payout(p), cuenta: p.cuenta, identidad: identidadDe(p.cuenta), at: p.at, salioCentavos: p.manual ? null : p.montoCentavos, recibidoCentavos, llegoAt: recibidoCentavos === null ? null : d!.datos.at ?? p.at, billetera: d?.datos.billetera ?? null,
      estado: recibidoCentavos !== null ? 'registrado' as const : d?.solucion === 'no_es_payout' ? 'descartado' as const : 'pendiente' as const };
  }).sort((a, b) => b.at.localeCompare(a.at) || a.cuenta.localeCompare(b.cuenta));

  /** Arrastre abierto de la cadena; si se cerró, con cuánto. Se muestra en su última cuenta. */
  const arrastre = new Map(realizado.cadenas.map((c) => [c.cuentas.at(-1)!, c.cerrada
    ? realizado.eventos.find((e) => e.cadena === c.cuentas[0] && ES_CIERRE.has(e.tipo))?.centavos ?? 0 : c.acumuladoCentavos]));
  const precioDe = (v: VidaDeCuenta) => {
    const d = compradas.has(v.cuenta) ? decision.get(claves.precio(v.cuenta)) : null;
    return d?.solucion === 'cargar_precio' ? { centavos: d.datos.precioCentavos!, billetera: d.datos.billetera ?? null } : null;
  };

  return {
    partidaAt: partida?.at ?? null, billeteras: billeterasParaElegir(titular), arrastreHeredadoCentavos: realizado.arrastrePendienteCentavos,
    cuentas: cuentas.map((v) => {
      const precio = precioDe(v);
      if (precio) anotar(v.cuenta, { at: v.primeraVezAt, tipo: 'compra', detalle: null, resultadoCentavos: null, arrastreCentavos: -precio.centavos, saldoCentavos: v.saldoInicialCentavos });
      const fin = finDeLaCuenta(v);
      if (fin) anotar(v.cuenta, { at: fin.at, tipo: fin.tipo, detalle: null, resultadoCentavos: null, arrastreCentavos: null, saldoCentavos: null });
      return {
        cuenta: v.cuenta, empresa: nombreDeEmpresa(v.programa.codigoEmpresa), plan: v.programa.producto, fase: v.programa.fase, tamanoCentavos: v.saldoInicialCentavos,
        diasOperados: v.diasOperados, identidad: identidadDe(v.cuenta), estado: v.estado, desde: v.primeraVezAt, cerradaAt: cerradaDesde(v),
        saldoCentavos: v.saldoActualCentavos, pisoCentavos: v.pisoCentavos, faltaConfirmar: v.estado === 'viva' ? v.faltaConfirmar : null,
        vieneDe: v.vieneDe, pasoA: v.pasoA, arrastreCentavos: arrastre.get(v.cuenta) ?? null,
        llevaPrecio: compradas.has(v.cuenta), faltaPrecio: sinPrecio.has(v.cuenta), sinOrigen: sinOrigen.has(v.cuenta), precio, quemadaAMano: decision.get(claves.quema(v.cuenta))?.clave ?? null, pasoALive: decision.get(claves.live(v.cuenta))?.clave ?? null, yaLaTenia: decision.get(claves.heredada(v.cuenta))?.clave ?? null, unidaAMano: (v.vieneDe && decision.get(claves.pase(v.vieneDe))?.clave) || null,
        // Lo último arriba; en un mismo instante, el cierre después del trade que lo causó.
        movimientos: movimientos.get(v.cuenta)!.sort((a, b) => b.at.localeCompare(a.at) || Number(b.tipo === fin?.tipo) - Number(a.tipo === fin?.tipo)),
      };
    }),
    payouts,
  };
}

export const cambiarCuentas = (usuarioId: string, autorId: string, cambios: readonly CambioDeCuenta[], ahora = new Date()) =>
  guardarCambios(usuarioId, autorId, 'cambio_de_cuentas', cambios, (t, periodosCerrados) => revisarCambiosDeCuenta(cambios,
    { cuentas: t.estado.cuentas, payouts: t.estado.payouts, compradas: cadenasQue(t, 'comprada'), sinOrigen: cadenasQue(t, 'sinOrigen'), decisiones: t.decisiones, billeteras: t.contable.billeteras, partidaAt: t.estado.partida?.at ?? null, periodosCerrados }, ahora), ahora,
    (cliente, t) => pasarIdentidadesALive(cliente, usuarioId, t, new Set(cambios.flatMap((c) => c.tipo === 'paso_a_live' ? c.cuenta : []))));
