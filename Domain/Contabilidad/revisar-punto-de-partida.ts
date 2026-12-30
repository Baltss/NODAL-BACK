import type { Decision } from '../Decisiones/aplicar-decisiones';
import { pisoDeEtapa, type PisosPorEtapa } from '../Cuentas/pisos-por-etapa';
import { claves } from '../Incidencias/claves';
import type { CuentaDeclarada, PuntoDePartida } from './ganancia-realizada';

/** Lo que carga el trader de cada cuenta. */
export type CuentaCargada = Readonly<{
  cuenta: string;
  arrastreCentavos: number;
  /** Qué día de su fase le toca operar; null si ya está cerrada. */
  etapa: number | null;
  /** El que copió de la firma; se ignora si la etapa alcanza para saberlo. */
  pisoCentavos: number | null;
  plan: 'Growth' | 'Pro' | null;
  /** Ninja no la muestra: su PC está apagada. */
  aMano: Readonly<{ saldoCentavos: number; identidad: string | null }> | null;
}>;

/** Con qué arranca el trader. El saldo del broker no se declara: sale de Ninja. */
export type DatosDePartida = Readonly<{ cuentas: readonly CuentaCargada[]; billeteras: readonly Readonly<{ nombre: string; saldoCentavos: number }>[] }>;

/** Lo que la app sabe de una cuenta que se puede declarar. */
export type CuentaParaDeclarar = Readonly<{
  cuenta: string;
  /** Si ya se cerró, solo importa su arrastre. */
  abierta: boolean;
  /** Está en su saldo inicial: puede no haber operado nunca. */
  puedeSerPrimera: boolean;
  /** Los pisos de cada plan que puede tener; en FTMO son dos y lo dice el trader. */
  planes: readonly Readonly<{ plan: 'Growth' | 'Pro' | null; pisos: PisosPorEtapa }>[];
  /** Cómo la tiene hoy la app. */
  hoy: Readonly<{ etapa: number | null; pisoCentavos: number | null }>;
  /** Lo que declaró antes, si lo hizo. */
  declarada: CuentaDeclarada | null;
  /** Por qué no se puede declarar. */
  impedimento: string | null;
}>;

const ADELANTO_MAXIMO_MS = 3_600_000;
const ULTIMA_ETAPA = 200;
const plata = (centavos: number) => `US$ ${(centavos / 100).toLocaleString('es-AR', { minimumFractionDigits: 2 })}`;

const decidir = (at: string, declaradas: readonly CuentaDeclarada[], motivo: string): Decision =>
  ({ clave: claves.partida, solucion: 'confirmar_punto_de_partida', datos: { at, declaradas }, motivo });

function revisarCuenta(c: CuentaCargada, sabe: CuentaParaDeclarar, at: string): string | CuentaDeclarada {
  const previa = sabe.declarada;
  if (sabe.impedimento) return sabe.impedimento;
  if (c.arrastreCentavos < 0) return `El flotante de ${c.cuenta} va sin signo: es lo que te falta recuperar.`;
  const base = { cuenta: c.cuenta, arrastreCentavos: c.arrastreCentavos, ...((previa?.aMano ?? c.aMano) && { aMano: previa?.aMano ?? c.aMano! }) };
  if (!sabe.abierta) return { ...base, at: previa?.at ?? at, etapa: previa?.etapa ?? null, pisoCentavos: previa?.pisoCentavos ?? null, ...(previa?.plan && { plan: previa.plan }) };
  if (c.etapa === null || c.etapa < 1 || c.etapa > ULTIMA_ETAPA) return `Elegí la etapa de ${c.cuenta}.`;
  if (c.etapa === 1 && !sabe.puedeSerPrimera) return `${c.cuenta} no está en su saldo inicial: ya operó. Elegí otra etapa.`;
  const deSuPlan = sabe.planes.find((p) => p.plan === c.plan);
  if (!deSuPlan) return `Decí si ${c.cuenta} es Growth o Pro.`;
  const { pisos, plan } = deSuPlan;
  const exacto = pisoDeEtapa(pisos, c.etapa);
  const pisoCentavos = exacto ?? c.pisoCentavos;
  if (pisoCentavos === null) return `Copiá de la firma el piso de ${c.cuenta}.`;
  if (exacto === null && (pisoCentavos < pisos.minimoCentavos || pisoCentavos > pisos.maximoCentavos)) return `El piso de ${c.cuenta} tiene que estar entre ${plata(pisos.minimoCentavos)} y ${plata(pisos.maximoCentavos)}.`;
  // Si lo de hoy no cambió, queda lo que dijo aquella vez: la app ya lo viene siguiendo desde ahí.
  const igual = previa && previa.etapa !== null && c.etapa === sabe.hoy.etapa && pisoCentavos === sabe.hoy.pisoCentavos && (previa.plan ?? null) === plan;
  return { ...base, ...(plan && { plan }), ...(igual ? { at: previa.at, etapa: previa.etapa, pisoCentavos: previa.pisoCentavos } : { at, etapa: c.etapa, pisoCentavos }) };
}

function revisarCuentas(cargadas: readonly CuentaCargada[], conocidas: ReadonlyMap<string, CuentaParaDeclarar>, obligatorias: readonly string[], at: string): string | CuentaDeclarada[] {
  const numeros = new Set(cargadas.map((c) => c.cuenta));
  if (numeros.size !== cargadas.length) return 'Hay una cuenta repetida.';
  const falta = obligatorias.find((c) => !numeros.has(c));
  if (falta) return `Falta completar ${falta}. Actualizá la página.`;
  const declaradas: CuentaDeclarada[] = [];
  for (const c of cargadas) {
    const sabe = conocidas.get(c.cuenta);
    const r = sabe ? revisarCuenta(c, sabe, at) : `NODAL no reconoce ${c.cuenta}. Copiala tal como figura en NinjaTrader.`;
    if (typeof r === 'string') return r;
    declaradas.push(r);
  }
  return declaradas;
}

/** Revisa el punto de partida. Todas las cuentas vivas que se ven tienen que estar completas, y sin el saldo del broker no hay con qué arrancar. */
export function revisarPuntoDePartida(datos: DatosDePartida, estado: Readonly<{
  partida: PuntoDePartida | null;
  /** Saldos de las cuentas broker que se vieron. */
  broker: readonly Readonly<{ saldoCentavos: number | null }>[];
  /** Cuándo se vio por primera vez cada cuenta prop. */
  vistas: readonly string[];
  conocidas: ReadonlyMap<string, CuentaParaDeclarar>;
  obligatorias: readonly string[];
}>, ahora: Date): string | Decision {
  if (estado.partida) return 'Ya hiciste tu punto de partida.';
  if (!estado.broker.some((b) => b.saldoCentavos !== null)) return 'Todavía no se ve el saldo de tu broker. Instalá el conector en la PC donde lo usás y conectá la cuenta en NinjaTrader.';
  // El reloj de una PC puede estar un poco adelantado: una cuenta que ya se veía no puede quedar como comprada después.
  const tope = new Date(ahora.getTime() + ADELANTO_MAXIMO_MS).toISOString();
  const at = [ahora.toISOString(), ...estado.vistas.filter((v) => v <= tope)].sort().at(-1)!;
  const cuentas = revisarCuentas(datos.cuentas, estado.conocidas, estado.obligatorias, at);
  return typeof cuentas === 'string' ? cuentas : decidir(at, cuentas, 'Punto de partida');
}

/** Corrige las cuentas o suma una que faltó. El momento no se mueve, porque cambiaría qué trades cuentan. */
export function corregirPuntoDePartida(cargadas: readonly CuentaCargada[], estado: Readonly<{
  partida: PuntoDePartida | null;
  hayMesesCerrados: boolean;
  conocidas: ReadonlyMap<string, CuentaParaDeclarar>;
  obligatorias: readonly string[];
}>, ahora: Date): string | Decision {
  if (!estado.partida) return 'Primero hacé tu punto de partida.';
  if (estado.hayMesesCerrados) return 'Ya hay meses cerrados con ese punto de partida: no se modifica.';
  const cuentas = revisarCuentas(cargadas, estado.conocidas, estado.obligatorias, ahora.toISOString());
  return typeof cuentas === 'string' ? cuentas : decidir(estado.partida.at, cuentas, 'Punto de partida corregido');
}
