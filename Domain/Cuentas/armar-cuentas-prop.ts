import type { Trade } from '../Trades/armar-trades';
import { diaDeTrading } from '../Dinero/dia-de-trading';
import { objetivoDeEvaluacionCentavos, pisoDelDia, tradeQuemoCuenta, type DatosDePiso } from './reglas-de-piso';

export type ObservacionDeInventario = Readonly<{ cuenta: string; at: string; saldo: number | null }>;

export type ProgramaDeCuenta = Omit<DatosDePiso, 'saldoInicialCentavos'> & Readonly<{
  /** Saldo con el que la firma entrega la cuenta (sale del programa, por su nombre). null si no se conoce. */
  tamanoCentavos?: number | null;
}>;

export type VidaDeCuenta = Readonly<{
  cuenta: string;
  programa: ProgramaDeCuenta;
  /** Primera vez que Ninja mostró la cuenta: la fecha de compra. */
  primeraVezAt: string;
  ultimaVezAt: string;
  saldoInicialCentavos: number;
  saldoActualCentavos: number;
  estado: 'viva' | 'quemada' | 'paso_a_funded' | 'desaparecida';
  /** El trade que la quemó (hora de cierre). */
  quemadaAt: string | null;
  alcanzoObjetivo: boolean;
  /** Si el programa no tiene regla de piso, la quema no se puede decidir sola. */
  sinReglaDePiso: boolean;
  /** Evaluación de la que viene (funded) o funded a la que pasó (evaluación). */
  vieneDe: string | null;
  pasoA: string | null;
}>;

const centavos = (valor: number) => Math.round(valor * 100);

/** Id personal de la cuenta en las firmas que lo tienen (Lucid, MFF): los dígitos menos la secuencia final. */
function idPersonal(cuenta: string, programa: ProgramaDeCuenta): string | null {
  if (!['LUCID', 'MFF'].includes(programa.codigoEmpresa)) return null;
  const digitos = cuenta.replace(/\D/g, '');
  return digitos.length > 3 ? digitos.slice(0, -3) : null;
}

/** Vida de una cuenta: piso de cada día, quema y objetivo, recorriendo sus trades en orden. */
function vidaDe(cuenta: string, programa: ProgramaDeCuenta, trades: readonly Trade[], vistas: readonly ObservacionDeInventario[], ultimoInventarioAt: string) {
  const ordenados = [...trades].filter((t) => t.estado === 'closed' && t.saldoInicial !== null && t.saldoFinal !== null)
    .sort((a, b) => a.abiertoAt.localeCompare(b.abiertoAt));
  const primeraVista = vistas.find((v) => v.saldo !== null);
  // El saldo inicial es el del programa: una cuenta comprada antes de empezar a observarla ya no muestra el inicial.
  const saldoInicialCentavos = programa.tamanoCentavos ?? centavos(primeraVista?.saldo ?? ordenados[0]?.saldoInicial ?? 0);
  const datos = { ...programa, saldoInicialCentavos };
  const sinReglaDePiso = pisoDelDia(datos, saldoInicialCentavos) === null;
  const objetivo = objetivoDeEvaluacionCentavos(datos);

  let maximoCierreAnterior = saldoInicialCentavos;
  let cierreDelDia: { dia: string; saldo: number } | null = null;
  let quemadaAt: string | null = null;
  let alcanzoObjetivo = false;
  let saldoActualCentavos = saldoInicialCentavos;
  for (const trade of ordenados) {
    const dia = diaDeTrading(trade.planoAt ?? trade.abiertoAt);
    // Al empezar otro día, el cierre del día anterior puede subir el piso.
    if (cierreDelDia && cierreDelDia.dia !== dia) maximoCierreAnterior = Math.max(maximoCierreAnterior, cierreDelDia.saldo);
    const piso = pisoDelDia(datos, maximoCierreAnterior);
    const cierre = centavos(trade.saldoFinal!);
    const minimo = trade.minimoNetLiq === null ? cierre : Math.min(centavos(trade.minimoNetLiq), cierre);
    if (!quemadaAt && piso !== null && tradeQuemoCuenta(minimo, cierre, piso)) quemadaAt = trade.planoAt ?? trade.ultimoEventoAt;
    if (programa.fase === 'Evaluation' && objetivo !== null && cierre >= saldoInicialCentavos + objetivo) alcanzoObjetivo = true;
    cierreDelDia = { dia, saldo: cierre };
    saldoActualCentavos = cierre;
  }
  const ultimaVezAt = [vistas.at(-1)?.at, ordenados.at(-1)?.ultimoEventoAt].filter(Boolean).sort().at(-1)!;
  const primeraVezAt = [vistas[0]?.at, ordenados[0]?.abiertoAt].filter(Boolean).sort()[0]!;
  // Desaparecida: Ninja la dejó de mostrar mientras seguía mostrando otras cuentas.
  const desaparecida = vistas.length > 0 && vistas.at(-1)!.at < ultimoInventarioAt;
  return { cuenta, programa, primeraVezAt, ultimaVezAt, saldoInicialCentavos, saldoActualCentavos, quemadaAt, alcanzoObjetivo, sinReglaDePiso, desaparecida };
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
): VidaDeCuenta[] {
  const ultimoInventarioAt = vistas.map((v) => v.at).sort().at(-1) ?? '';
  const vidas = [...cuentas].map(([cuenta, programa]) => vidaDe(cuenta, programa,
    trades.filter((t) => t.accountName === cuenta), vistas.filter((v) => v.cuenta === cuenta).sort((a, b) => a.at.localeCompare(b.at)), ultimoInventarioAt))
    // Una cuenta de la que Ninja nunca mostró nada no tiene vida que calcular.
    .filter((v) => v.primeraVezAt !== undefined);

  const pasoA = new Map<string, string>();
  const vieneDe = new Map<string, string>();
  for (const funded of vidas.filter((v) => v.programa.fase === 'Funded').sort((a, b) => a.primeraVezAt.localeCompare(b.primeraVezAt))) {
    const id = idPersonal(funded.cuenta, funded.programa);
    const evaluacion = vidas
      .filter((v) => v.programa.fase === 'Evaluation' && v.alcanzoObjetivo && v.desaparecida && !v.quemadaAt && !pasoA.has(v.cuenta)
        && v.programa.codigoEmpresa === funded.programa.codigoEmpresa && v.programa.producto === funded.programa.producto
        && idPersonal(v.cuenta, v.programa) === id && v.primeraVezAt < funded.primeraVezAt)
      .sort((a, b) => b.ultimaVezAt.localeCompare(a.ultimaVezAt))[0];
    if (evaluacion) {
      pasoA.set(evaluacion.cuenta, funded.cuenta);
      vieneDe.set(funded.cuenta, evaluacion.cuenta);
    }
  }

  return vidas.map(({ desaparecida, ...v }) => ({
    ...v,
    estado: v.quemadaAt ? 'quemada' : pasoA.has(v.cuenta) ? 'paso_a_funded' : desaparecida ? 'desaparecida' : 'viva',
    vieneDe: vieneDe.get(v.cuenta) ?? null,
    pasoA: pasoA.get(v.cuenta) ?? null,
  }));
}
