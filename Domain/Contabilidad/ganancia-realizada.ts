import { finDeLaCuenta, type VidaDeCuenta } from '../Cuentas/armar-cuentas-prop';
import type { MovimientoDelLibro } from '../Libro/armar-libro';
import type { PayoutDecidido } from '../Payouts/detectar-payouts';

/** Lo que el trader declara al empezar: desde cuándo cuenta la app y cuánto arrastre trae. */
export type PuntoDePartida = Readonly<{ at: string; arrastreHeredadoCentavos: number }>;

export type EventoRealizado = Readonly<{
  fecha: string;
  /** Primera cuenta de la cadena (evaluación → funded) que lo originó. */
  cadena: string;
  tipo: 'payout' | 'quema' | 'pase_a_live' | 'arrastre_recuperado' | 'arrastre_perdido';
  centavos: number;
}>;

export type Cadena = Readonly<{
  cuentas: readonly string[];
  /** La tenía al punto de partida: sin precio, y su ganancia recupera primero el arrastre heredado. */
  heredada: boolean;
  /** Evaluación comprada después del punto de partida: la única que lleva precio. */
  comprada: boolean;
  sinPrecio: boolean;
  /** Una funded no se compra: si apareció después y no se sabe de qué evaluación viene, lo tiene que decir el trader. */
  sinOrigen: boolean;
  cerrada: boolean;
  /** Resultado abierto (flotante) de una cadena viva. */
  acumuladoCentavos: number;
}>;

/** Lo que cierra una cadena y realiza todo lo que llevaba acumulado. */
export const ES_CIERRE: ReadonlySet<EventoRealizado['tipo']> = new Set(['quema', 'pase_a_live']);
const ORDEN = { precio: 0, linea: 1, payout: 2, quema: 3, pase_a_live: 3 } as const;

/**
 * Ganancia realizada, con la regla de la planilla: cada cadena de cuenta (evaluación y su
 * funded) acumula su precio, su parte del broker y sus payouts. Un payout realiza lo que
 * supera el arrastre (lo negativo sigue arrastrándose); una quema realiza todo lo acumulado.
 * Lo realizado por cadenas heredadas recupera primero el arrastre heredado; cuando ya no
 * queda ninguna heredada viva, el resto del arrastre se pierde.
 */
export function calcularGananciaRealizada(datos: Readonly<{
  partida: PuntoDePartida;
  cuentas: readonly VidaDeCuenta[];
  libro: readonly MovimientoDelLibro[];
  payouts: readonly PayoutDecidido[];
  precios: ReadonlyMap<string, number>;
  /** Vistas después del punto de partida, pero que el trader ya tenía. */
  yaLasTenia?: ReadonlySet<string>;
}>): { eventos: EventoRealizado[]; cadenas: Cadena[]; arrastrePendienteCentavos: number } {
  const porCuenta = new Map(datos.cuentas.map((c) => [c.cuenta, c]));
  const eventos: EventoRealizado[] = [];
  const cadenas: Cadena[] = [];

  for (const inicio of datos.cuentas.filter((c) => !c.vieneDe || !porCuenta.has(c.vieneDe))) {
    const vidas: VidaDeCuenta[] = [inicio];
    while (vidas.at(-1)!.pasoA && porCuenta.has(vidas.at(-1)!.pasoA!)) vidas.push(porCuenta.get(vidas.at(-1)!.pasoA!)!);
    const nombres = new Set(vidas.map((v) => v.cuenta));
    const heredada = inicio.primeraVezAt <= datos.partida.at || Boolean(datos.yaLasTenia?.has(inicio.cuenta));
    const comprada = !heredada && inicio.programa.fase === 'Evaluation';
    const precio = comprada ? datos.precios.get(inicio.cuenta) : 0;
    const ultima = vidas.at(-1)!;

    const pasos: { fecha: string; orden: number; tipo: keyof typeof ORDEN; centavos: number }[] = [
      ...(precio ? [{ fecha: inicio.primeraVezAt, orden: ORDEN.precio, tipo: 'precio' as const, centavos: -precio }] : []),
      ...datos.libro.filter((m) => m.fecha > datos.partida.at).flatMap((m) => m.lineas.filter((l) => nombres.has(l.cuenta))
        .map((l) => ({ fecha: m.fecha, orden: ORDEN.linea, tipo: 'linea' as const, centavos: l.centavos }))),
      ...datos.payouts.filter((p) => p.confirmado && nombres.has(p.cuenta) && p.at > datos.partida.at)
        .map((p) => ({ fecha: p.at, orden: ORDEN.payout, tipo: 'payout' as const, centavos: p.recibidoCentavos })),
    ].sort((a, b) => a.fecha.localeCompare(b.fecha) || a.orden - b.orden);
    // El cierre va después de todos sus trades: el que quema la cuenta suele cerrar en el broker después que en la prop.
    // Un payout que llega más tarde no lo mueve de fecha: cuenta entero en su mes.
    const fin = finDeLaCuenta(ultima);
    if (fin) {
      const fecha = [fin.at, ...pasos.filter((p) => p.tipo !== 'payout').map((p) => p.fecha)].sort().at(-1)!;
      pasos.splice(pasos.findLastIndex((p) => p.fecha <= fecha) + 1, 0, { fecha, orden: ORDEN[fin.tipo], tipo: fin.tipo, centavos: 0 });
    }

    let acumulado = 0;
    for (const p of pasos) {
      acumulado += p.centavos;
      if (p.tipo === 'payout') {
        if (acumulado > 0) eventos.push({ fecha: p.fecha, cadena: inicio.cuenta, tipo: 'payout', centavos: acumulado });
        acumulado = Math.min(acumulado, 0);
      } else if (p.tipo === 'quema' || p.tipo === 'pase_a_live') {
        eventos.push({ fecha: p.fecha, cadena: inicio.cuenta, tipo: p.tipo, centavos: acumulado });
        acumulado = 0;
      }
    }
    cadenas.push({ cuentas: [...nombres], heredada, comprada, sinPrecio: precio === undefined, sinOrigen: !heredada && !comprada, cerrada: fin !== null, acumuladoCentavos: acumulado });
  }

  // El arrastre heredado se recupera con lo realizado por las cadenas heredadas, en orden de fecha.
  const heredadas = new Set(cadenas.filter((c) => c.heredada).map((c) => c.cuentas[0]));
  const cierreDeHeredadas = cadenas.some((c) => c.heredada && !c.cerrada) ? null
    : eventos.filter((e) => heredadas.has(e.cadena) && ES_CIERRE.has(e.tipo)).map((e) => e.fecha).sort().at(-1) ?? datos.partida.at;
  let pendiente = datos.partida.arrastreHeredadoCentavos;
  for (const e of [...eventos].sort((a, b) => a.fecha.localeCompare(b.fecha))) {
    if (pendiente > 0 && heredadas.has(e.cadena) && e.centavos > 0) {
      const recuperado = Math.min(pendiente, e.centavos);
      eventos.push({ fecha: e.fecha, cadena: e.cadena, tipo: 'arrastre_recuperado', centavos: -recuperado });
      pendiente -= recuperado;
    }
  }
  if (pendiente > 0 && cierreDeHeredadas) {
    eventos.push({ fecha: cierreDeHeredadas, cadena: '', tipo: 'arrastre_perdido', centavos: -pendiente });
    pendiente = 0;
  }
  return { eventos: eventos.sort((a, b) => a.fecha.localeCompare(b.fecha)), cadenas, arrastrePendienteCentavos: pendiente };
}

/** Comisión de la mesa sobre la ganancia realizada del período: la acordada con el trader o, si no hay acuerdo, los tramos generales. */
export function calcularComisionDeMesa(gananciaCentavos: number, acuerdoBps: number | null = null): { centavos: number; etiqueta: string } {
  if (acuerdoBps !== null) return { centavos: Math.round(Math.max(gananciaCentavos, 0) * acuerdoBps / 10_000), etiqueta: `${acuerdoBps / 100}%` };
  if (gananciaCentavos <= 0) return { centavos: 0, etiqueta: 'Sin comisión' };
  if (gananciaCentavos < 1_000_000) return { centavos: Math.min(Math.round(gananciaCentavos * 0.5), 440_000), etiqueta: '50% · tope US$ 4.400' };
  if (gananciaCentavos < 1_500_000) return { centavos: Math.min(Math.round(gananciaCentavos * 0.4), 550_000), etiqueta: '40% · tope US$ 5.500' };
  if (gananciaCentavos < 3_500_000) return { centavos: Math.round(gananciaCentavos * 0.35), etiqueta: '35%' };
  return { centavos: Math.round(gananciaCentavos * 0.25), etiqueta: '25%' };
}
