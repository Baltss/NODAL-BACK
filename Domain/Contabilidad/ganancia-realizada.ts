import { finDeLaCuenta, type VidaDeCuenta } from '../Cuentas/armar-cuentas-prop';
import type { MovimientoDelLibro } from '../Libro/armar-libro';
import type { PayoutDecidido } from '../Payouts/detectar-payouts';

/** Una cuenta prop que el trader ya tenía al empezar, con lo que la app no puede saber de ella. */
export type CuentaDeclarada = Readonly<{
  cuenta: string;
  /** Lo que le faltaba recuperar al punto de partida: su precio y lo perdido en el broker. */
  arrastreCentavos: number;
  /** Desde cuándo valen la etapa y el piso; las dos son null si ya estaba cerrada cuando la agregó. */
  at: string;
  etapa: number | null;
  pisoCentavos: number | null;
  /** FTMO: Growth o Pro. */
  plan?: 'Growth' | 'Pro';
  /** Ninja no la mostraba: su PC estaba apagada. */
  aMano?: Readonly<{ saldoCentavos: number; identidad: string | null }>;
}>;

/** Lo que el trader declara al empezar: desde cuándo cuenta la app y qué cuentas trae. */
export type PuntoDePartida = Readonly<{ at: string; cuentas: readonly CuentaDeclarada[] }>;

export type EventoRealizado = Readonly<{
  fecha: string;
  /** Primera cuenta de la cadena (evaluación → funded) que lo originó. */
  cadena: string;
  tipo: 'payout' | 'quema' | 'pase_a_live';
  centavos: number;
}>;

export type Cadena = Readonly<{
  cuentas: readonly string[];
  /** La tenía al punto de partida: en vez de precio, empieza con el arrastre que declaró el trader. */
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
const ORDEN = { inicio: 0, linea: 1, payout: 2, quema: 3, pase_a_live: 3 } as const;

/**
 * Ganancia realizada, con la regla de la planilla: cada cadena de cuenta (evaluación y su
 * funded) acumula su precio, su parte del broker y sus payouts. Un payout realiza lo que
 * supera el arrastre (lo negativo sigue arrastrándose); una quema realiza todo lo acumulado.
 * Una cadena que ya tenía al punto de partida empieza con el arrastre que declaró, en vez del precio.
 */
export function calcularGananciaRealizada(datos: Readonly<{
  partida: PuntoDePartida;
  cuentas: readonly VidaDeCuenta[];
  libro: readonly MovimientoDelLibro[];
  payouts: readonly PayoutDecidido[];
  precios: ReadonlyMap<string, number>;
}>): { eventos: EventoRealizado[]; cadenas: Cadena[] } {
  const porCuenta = new Map(datos.cuentas.map((c) => [c.cuenta, c]));
  const eventos: EventoRealizado[] = [];
  const cadenas: Cadena[] = [];
  const declaradas = new Map(datos.partida.cuentas.map((c) => [c.cuenta, c.arrastreCentavos]));

  for (const inicio of datos.cuentas.filter((c) => !c.vieneDe || !porCuenta.has(c.vieneDe))) {
    const vidas: VidaDeCuenta[] = [inicio];
    while (vidas.at(-1)!.pasoA && porCuenta.has(vidas.at(-1)!.pasoA!)) vidas.push(porCuenta.get(vidas.at(-1)!.pasoA!)!);
    const nombres = new Set(vidas.map((v) => v.cuenta));
    const heredada = inicio.primeraVezAt <= datos.partida.at || vidas.some((v) => declaradas.has(v.cuenta));
    const comprada = !heredada && inicio.programa.fase === 'Evaluation';
    const precio = comprada ? datos.precios.get(inicio.cuenta) : 0;
    const traia = vidas.reduce((t, v) => t + (declaradas.get(v.cuenta) ?? 0), 0);
    const ultima = vidas.at(-1)!;

    const pasos: { fecha: string; orden: number; tipo: keyof typeof ORDEN; centavos: number }[] = [
      ...(precio ? [{ fecha: inicio.primeraVezAt, orden: ORDEN.inicio, tipo: 'inicio' as const, centavos: -precio }] : []),
      ...(traia ? [{ fecha: datos.partida.at, orden: ORDEN.inicio, tipo: 'inicio' as const, centavos: -traia }] : []),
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

  return { eventos: eventos.sort((a, b) => a.fecha.localeCompare(b.fecha)), cadenas };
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
