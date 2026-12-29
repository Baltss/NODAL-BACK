import type { Decision } from '../Decisiones/aplicar-decisiones';
import { claves } from '../Incidencias/claves';
import type { PuntoDePartida } from './ganancia-realizada';

/** Con qué arranca el trader. El saldo del broker no se declara: sale de Ninja. */
export type DatosDePartida = Readonly<{ arrastreCentavos: number; billeteras: readonly Readonly<{ nombre: string; saldoCentavos: number }>[] }>;

const ADELANTO_MAXIMO_MS = 3_600_000;

const decidir = (at: string, arrastreHeredadoCentavos: number, motivo: string): Decision =>
  ({ clave: claves.partida, solucion: 'confirmar_punto_de_partida', datos: { at, arrastreHeredadoCentavos }, motivo });

/** Revisa el punto de partida. Que falten cuentas prop no lo frena; que no se vea el broker, sí: sin su saldo no hay con qué arrancar. */
export function revisarPuntoDePartida(datos: DatosDePartida, estado: Readonly<{
  partida: PuntoDePartida | null;
  /** Saldos de las cuentas broker que se vieron. */
  broker: readonly Readonly<{ saldoCentavos: number | null }>[];
  /** Cuándo se vio por primera vez cada cuenta prop. */
  vistas: readonly string[];
}>, ahora: Date): string | Decision {
  if (estado.partida) return 'Ya hiciste tu punto de partida.';
  if (!estado.broker.some((b) => b.saldoCentavos !== null)) return 'Todavía no se ve el saldo de tu broker. Instalá el conector en la PC donde lo usás y conectá la cuenta en NinjaTrader.';
  if (datos.arrastreCentavos < 0) return 'El arrastre va sin signo: es lo que te falta recuperar.';
  // El reloj de una PC puede estar un poco adelantado: una cuenta que ya se veía no puede quedar como comprada después.
  const tope = new Date(ahora.getTime() + ADELANTO_MAXIMO_MS).toISOString();
  return decidir([ahora.toISOString(), ...estado.vistas.filter((v) => v <= tope)].sort().at(-1)!, datos.arrastreCentavos, 'Punto de partida');
}

/** Corrige solo el arrastre: el momento no se mueve, porque cambiaría qué trades cuentan. */
export function revisarArrastre(arrastreCentavos: number, partida: PuntoDePartida | null, hayMesesCerrados: boolean): string | Decision {
  if (!partida) return 'Primero hacé tu punto de partida.';
  if (hayMesesCerrados) return 'Ya hay meses cerrados con ese arrastre: no se modifica.';
  if (arrastreCentavos < 0) return 'El arrastre va sin signo: es lo que te falta recuperar.';
  return decidir(partida.at, arrastreCentavos, 'Arrastre corregido');
}
