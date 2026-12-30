import type { Trade } from '../Trades/armar-trades';
import { diaDeTrading } from '../Dinero/dia-de-trading';
import { reglaDePiso, tradeQuemoCuenta, type DatosDePiso } from './reglas-de-piso';

/** Una vez que Ninja mostró la cuenta. `de`: la identidad dueña de la PC (no la PC: al reinstalar el conector figura como otra). */
export type ObservacionDeInventario = Readonly<{ cuenta: string; at: string; saldo: number | null; de: string; conexion: string }>;

export type ProgramaDeCuenta = Omit<DatosDePiso, 'saldoInicialCentavos'> & Readonly<{
  /** Saldo con el que la firma entrega la cuenta, si su nombre lo dice. */
  tamanoCentavos: number | null;
}>;

/** Lo que el trader confirmó de una cuenta porque la app no lo puede saber. */
export type Confirmado = Readonly<{
  /** FTMO: Growth o Pro. */
  plan?: string;
  /** Qué día de esta fase le tocaba operar en ese momento (3: E3 o F3); desde ahí la cuenta la app. */
  etapa?: Readonly<{ at: string; numero: number }>;
  /** Piso que mostraba la firma en ese momento; desde ahí lo sigue la app. */
  piso?: Readonly<{ at: string; centavos: number }>;
  quemada?: boolean;
  pasoALiveAt?: string;
  /** La funded a la que pasó esta evaluación. */
  pasoA?: string;
  /** Cierre del último trade antes de su primer payout. */
  primerPayoutAt?: string;
}>;

export type VidaDeCuenta = Readonly<{
  cuenta: string;
  programa: ProgramaDeCuenta;
  /** Primera vez que Ninja mostró la cuenta: la fecha de compra. */
  primeraVezAt: string;
  ultimaVezAt: string;
  saldoInicialCentavos: number;
  saldoActualCentavos: number;
  estado: 'viva' | 'quemada' | 'paso_a_funded' | 'paso_a_live' | 'desaparecida';
  /** Cierre del trade que la quemó, o la última vez que se la vio si ese trade no llegó. */
  quemadaAt: string | null;
  /** Cuándo dijo el trader que pasó a Live: no se opera más, pero puede seguir recibiendo payouts. */
  pasoALiveAt: string | null;
  alcanzoObjetivo: boolean;
  /** Qué día de esta fase le toca operar: 1 es E1 o F1. null: ya venía operando y nadie dijo en cuál estaba. */
  etapa: number | null;
  /** La app la vio desde que la entregó la firma: su etapa y su piso no los tiene que decir nadie. */
  seguidaDesdeElInicio: boolean;
  /** Con cuánto empezó el día de trading de hoy. */
  saldoDelDiaCentavos: number;
  /** Mejor cierre hasta ayer, del que sale el piso. */
  mejorCierreCentavos: number;
  /** Piso de hoy. null: su plan no tiene regla y nadie lo confirmó. */
  pisoCentavos: number | null;
  /** Qué falta para calcular el piso exacto: el plan, o el piso actual de una cuenta con historia previa. */
  faltaConfirmar: 'plan' | 'piso' | null;
  /** Evaluación de la que viene (funded) o funded a la que pasó (evaluación). */
  vieneDe: string | null;
  pasoA: string | null;
}>;

/** Cómo y cuándo terminó una cuenta que ya no se opera; null si sigue, o si no se sabe qué le pasó. */
export const finDeLaCuenta = (v: Pick<VidaDeCuenta, 'estado' | 'quemadaAt' | 'pasoALiveAt'>) =>
  v.estado === 'quemada' && v.quemadaAt ? { tipo: 'quema' as const, at: v.quemadaAt } : v.estado === 'paso_a_live' && v.pasoALiveAt ? { tipo: 'pase_a_live' as const, at: v.pasoALiveAt } : null;
/** Desde cuándo figura cerrada. */
export const cerradaDesde = (v: VidaDeCuenta) => finDeLaCuenta(v)?.at ?? (v.estado === 'viva' ? null : v.ultimaVezAt);

const centavos = (valor: number) => Math.round(valor * 100);
/** Tamaños que venden las firmas. Una cuenta se quema mucho antes de quedar más cerca de otro. */
const TAMANOS = [2_500_000, 5_000_000, 10_000_000, 15_000_000];
const tamanoMasCercano = (saldo: number) => TAMANOS.reduce((a, b) => Math.abs(b - saldo) < Math.abs(a - saldo) ? b : a);
/** Al conectar, Ninja carga las cuentas de a una: una lectura a medias no significa que falten. */
const MARGEN_DE_CARGA_MS = 60_000;

/** Id personal de la cuenta en las firmas que lo tienen (Lucid, MFF): los dígitos menos la secuencia final. */
function idPersonal(cuenta: string, programa: ProgramaDeCuenta): string | null {
  if (!['LUCID', 'MFF'].includes(programa.codigoEmpresa)) return null;
  const digitos = cuenta.replace(/\D/g, '');
  return digitos.length > 3 ? digitos.slice(0, -3) : null;
}

/**
 * Cuentas que Ninja dejó de mostrar: su conexión, de la misma identidad, siguió mostrando otras. Una PC
 * apagada o una firma desconectada no dicen nada de sus cuentas.
 */
function cuentasQueYaNoAparecen(vistas: readonly ObservacionDeInventario[]): ReadonlySet<string> {
  const ultimas = new Map<string, ObservacionDeInventario>();
  for (const v of vistas) {
    const clave = `${v.cuenta} ${v.de}`;
    if (!ultimas.has(clave) || ultimas.get(clave)!.at < v.at) ultimas.set(clave, v);
  }
  const conexion = (v: ObservacionDeInventario) => `${v.de} ${v.conexion}`;
  const ultimaDeConexion = new Map<string, string>();
  for (const v of ultimas.values()) if ((ultimaDeConexion.get(conexion(v)) ?? '') < v.at) ultimaDeConexion.set(conexion(v), v.at);
  const sigue = new Set([...ultimas.values()].filter((v) => Date.parse(ultimaDeConexion.get(conexion(v))!) - Date.parse(v.at) <= MARGEN_DE_CARGA_MS).map((v) => v.cuenta));
  return new Set([...ultimas.values()].map((v) => v.cuenta).filter((c) => !sigue.has(c)));
}

/** Vida de una cuenta: piso de cada día, quema y objetivo, recorriendo sus trades en orden. */
function vidaDe(cuenta: string, original: ProgramaDeCuenta, todos: readonly Trade[], vistas: readonly ObservacionDeInventario[], yaNoAparece: boolean, confirmado: Confirmado, ahora: Date) {
  const trades = todos.filter((t) => t.estado === 'closed' && t.saldoInicial !== null && t.saldoFinal !== null)
    .sort((a, b) => a.abiertoAt.localeCompare(b.abiertoAt));
  const saldos = [...vistas.filter((v) => v.saldo).map((v) => ({ at: v.at, saldo: centavos(v.saldo!) })),
    ...trades.flatMap((t) => [{ at: t.abiertoAt, saldo: centavos(t.saldoInicial!) }, { at: t.planoAt ?? t.ultimoEventoAt, saldo: centavos(t.saldoFinal!) }])]
    .sort((a, b) => a.at.localeCompare(b.at));
  const primero = saldos[0];
  const programa = { ...original, producto: original.producto ?? confirmado.plan ?? null, tamanoCentavos: original.tamanoCentavos ?? (primero ? tamanoMasCercano(primero.saldo) : null) };
  const saldoInicialCentavos = programa.tamanoCentavos ?? 0;
  const regla = reglaDePiso({ ...programa, saldoInicialCentavos });

  // El primer saldo que se le vio cuenta como cierre de ese día: es lo único que se sabe de antes.
  const nueva = !primero || primero.saldo === saldoInicialCentavos;
  let dia = primero ? diaDeTrading(primero.at) : '';
  let cierre = primero?.saldo ?? saldoInicialCentavos;
  let mejorCierre = saldoInicialCentavos;
  let saldoAlEmpezar = cierre;
  let confirmadoAplicado = false;
  const cambiarDeDia = (nuevo: string) => {
    if (nuevo > dia) { mejorCierre = Math.max(mejorCierre, cierre); saldoAlEmpezar = cierre; dia = nuevo; }
    if (confirmado.piso && regla && !confirmadoAplicado && diaDeTrading(confirmado.piso.at) <= dia) {
      mejorCierre = Math.max(mejorCierre, confirmado.piso.centavos + regla.drawdownCentavos);
      confirmadoAplicado = true;
    }
    if (regla?.seFijaConPayout && confirmado.primerPayoutAt && diaDeTrading(confirmado.primerPayoutAt) < dia) mejorCierre = Math.max(mejorCierre, regla.pisoMaximoCentavos + regla.drawdownCentavos);
  };
  /** Sin regla, vale el piso que confirmó el trader, quieto. */
  const piso = () => regla ? regla.pisoDelDia(mejorCierre, saldoAlEmpezar)
    : confirmado.piso && diaDeTrading(confirmado.piso.at) <= dia ? confirmado.piso.centavos : null;

  let quemadaAt: string | null = null;
  let alcanzoObjetivo = false;
  for (const trade of trades) {
    cambiarDeDia(diaDeTrading(trade.planoAt ?? trade.abiertoAt));
    cierre = centavos(trade.saldoFinal!);
    const minimo = trade.minimoNetLiq === null ? cierre : Math.min(centavos(trade.minimoNetLiq), cierre);
    const pisoDeHoy = piso();
    if (!quemadaAt && pisoDeHoy !== null && tradeQuemoCuenta(minimo, cierre, pisoDeHoy)) quemadaAt = trade.planoAt ?? trade.ultimoEventoAt;
    if (programa.fase === 'Evaluation' && regla && cierre >= regla.objetivoCentavos) alcanzoObjetivo = true;
  }
  const ultimaVezAt = [vistas.at(-1)?.at, trades.at(-1)?.ultimoEventoAt].filter(Boolean).sort().at(-1)!;
  const saldoActualCentavos = saldos.at(-1)?.saldo ?? saldoInicialCentavos;
  if (ultimaVezAt) cambiarDeDia(diaDeTrading(ultimaVezAt));
  // Aunque falten trades, el último saldo alcanza: quedó en el piso y Ninja la dejó de mostrar.
  const pisoAlFinal = piso();
  if (!quemadaAt && yaNoAparece && pisoAlFinal !== null && saldoActualCentavos <= pisoAlFinal) quemadaAt = ultimaVezAt;
  if (programa.fase === 'Evaluation' && regla && saldoActualCentavos >= regla.objetivoCentavos) alcanzoObjetivo = true;
  cambiarDeDia(diaDeTrading(ahora.toISOString()));
  const pisoCentavos = piso();

  const primeraVezAt = [vistas[0]?.at, trades[0]?.abiertoAt].filter(Boolean).sort()[0]!;
  // Los días anteriores a hoy que operó; en una cerrada, hasta su último trade.
  const dias = [...new Set(trades.map((t) => diaDeTrading(t.planoAt ?? t.abiertoAt)))].sort();
  const hoy = diaDeTrading(ahora.toISOString());
  const cerrada = quemadaAt || confirmado.quemada || confirmado.pasoALiveAt || yaNoAparece;
  const hasta = cerrada ? dias.at(-1) ?? hoy : hoy;
  const desde = confirmado.etapa ? { dia: diaDeTrading(confirmado.etapa.at), numero: confirmado.etapa.numero } : nueva ? { dia: '', numero: 1 } : null;
  const pisoSeguro = regla ? nueva || confirmadoAplicado || regla.estaFijo(mejorCierre) : confirmado.piso !== undefined;
  return {
    cuenta, programa, primeraVezAt, ultimaVezAt, saldoInicialCentavos, saldoActualCentavos,
    // Al pasarla a Live la firma puede vaciarla, y parece una quema: vale lo que dijo el trader.
    quemadaAt: confirmado.pasoALiveAt ? null : quemadaAt ?? (confirmado.quemada ? trades.at(-1)?.planoAt ?? ultimaVezAt : null), pasoALiveAt: confirmado.pasoALiveAt ?? null, alcanzoObjetivo, pisoCentavos,
    etapa: desde && desde.numero + dias.filter((d) => d >= desde.dia && d < hasta).length,
    seguidaDesdeElInicio: nueva, mejorCierreCentavos: mejorCierre, saldoDelDiaCentavos: dias.includes(hoy) ? saldoAlEmpezar : saldoActualCentavos,
    faltaConfirmar: programa.codigoEmpresa === 'FTMO' && !programa.producto ? 'plan' as const : pisoSeguro ? null : 'piso' as const,
  };
}

/**
 * Las cuentas prop del titular con su estado, calculado desde sus trades y lo que mostró
 * el inventario de Ninja. Una cuenta es su número: un número nuevo es siempre una compra
 * nueva. Pase a Funded: una evaluación con el objetivo cumplido desaparece y aparece una
 * funded de la misma empresa y producto (y mismo id personal, en las firmas que lo tienen).
 */
export function armarCuentasProp(
  cuentas: ReadonlyMap<string, ProgramaDeCuenta>,
  trades: readonly Trade[],
  vistas: readonly ObservacionDeInventario[],
  confirmados: ReadonlyMap<string, Confirmado> = new Map(),
  ahora = new Date(),
): VidaDeCuenta[] {
  const yaNoAparecen = cuentasQueYaNoAparecen(vistas);
  const vidas = [...cuentas].map(([cuenta, programa]) => vidaDe(cuenta, programa,
    trades.filter((t) => t.accountName === cuenta), vistas.filter((v) => v.cuenta === cuenta).sort((a, b) => a.at.localeCompare(b.at)), yaNoAparecen.has(cuenta), confirmados.get(cuenta) ?? {}, ahora))
    // Una cuenta de la que Ninja nunca mostró nada no tiene vida que calcular.
    .filter((v) => v.primeraVezAt !== undefined);

  // Los pases que indicó el trader mandan: esas cuentas no se vuelven a emparejar.
  const pasoA = new Map(vidas.flatMap((v) => { const a = confirmados.get(v.cuenta)?.pasoA; return a && cuentas.has(a) ? [[v.cuenta, a] as const] : []; }));
  const vieneDe = new Map([...pasoA].map(([evaluacion, funded]) => [funded, evaluacion]));
  for (const funded of vidas.filter((v) => v.programa.fase === 'Funded' && !vieneDe.has(v.cuenta)).sort((a, b) => a.primeraVezAt.localeCompare(b.primeraVezAt))) {
    const id = idPersonal(funded.cuenta, funded.programa);
    const evaluacion = vidas
      .filter((v) => v.programa.fase === 'Evaluation' && v.alcanzoObjetivo && yaNoAparecen.has(v.cuenta) && !v.quemadaAt && !pasoA.has(v.cuenta)
        && v.programa.codigoEmpresa === funded.programa.codigoEmpresa && planEnFunded(v.programa) === planEnFunded(funded.programa)
        && v.saldoInicialCentavos === funded.saldoInicialCentavos
        && idPersonal(v.cuenta, v.programa) === id && v.primeraVezAt < funded.primeraVezAt)
      .sort((a, b) => b.ultimaVezAt.localeCompare(a.ultimaVezAt))[0];
    if (evaluacion) {
      pasoA.set(evaluacion.cuenta, funded.cuenta);
      vieneDe.set(funded.cuenta, evaluacion.cuenta);
    }
  }

  return vidas.map((v) => ({
    ...v,
    estado: v.quemadaAt ? 'quemada' : v.pasoALiveAt ? 'paso_a_live' : pasoA.has(v.cuenta) ? 'paso_a_funded' : yaNoAparecen.has(v.cuenta) ? 'desaparecida' : 'viva',
    vieneDe: vieneDe.get(v.cuenta) ?? null,
    pasoA: pasoA.get(v.cuenta) ?? null,
  }));
}

/** Algunas firmas le cambian el nombre al plan al pasar a Funded. */
const PLAN_AL_PASAR: Readonly<Record<string, string>> = { 'TRADEFY Select': 'Select Flex', 'TOPSTEP Trading Combine': 'Express', 'TPT null': 'PRO' };
const planEnFunded = (p: ProgramaDeCuenta) => p.fase === 'Evaluation' ? PLAN_AL_PASAR[`${p.codigoEmpresa} ${p.producto}`] ?? p.producto : p.producto;
