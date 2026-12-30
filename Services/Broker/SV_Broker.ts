import type pg from 'pg';
import { cierreDe } from '../../Domain/Cobertura/conciliar-a-mano';
import { revisarCambiosDeBroker, type CambioDeBroker } from '../../Domain/Dinero/revisar-cambios-de-broker';
import { claves } from '../../Domain/Incidencias/claves';
import { periodoDe } from '../../Domain/Periodos/periodo';
import { rolDeCuenta } from '../Coberturas/SV_Coberturas';
import { guardarCambios } from '../Decisiones/SV_Decisiones';
import { titularDeHoy, type Titular } from '../Titular/SV_Titular';

const centavos = (valor: number) => Math.round(valor * 100);

/** Cuentas de nombre solo numérico, con los meses en los que operaron: pueden ser broker o prop. */
function cuentasNumericas({ estado, vistas }: Titular): Map<string, Set<string>> {
  const numericas = new Map<string, Set<string>>();
  for (const { cuenta, conexion } of [...vistas, ...estado.trades.map((t) => ({ cuenta: t.accountName, conexion: t.connectionName }))])
    if (/^\d+$/.test(cuenta) && rolDeCuenta(cuenta, conexion) && !numericas.has(cuenta)) numericas.set(cuenta, new Set());
  for (const t of estado.trades) numericas.get(t.accountName)?.add(periodoDe(cierreDe(t)));
  return numericas;
}

/** Lo que hay hoy en cada cuenta broker y si el libro coincide. */
export function saldosDelBroker(titular: Titular) {
  const { decisiones, cuentas: datos, vistas, estado } = titular;
  const confirmadas = new Map(decisiones.filter((d) => d.solucion === 'confirmar_tipo_de_cuenta').map((d) => [d.clave, d.datos.tipo!]));

  // El saldo real es lo último que se vio, en una lectura con el broker plano o en el inventario.
  const cuentas = [...cuentasNumericas(titular).keys()].filter((c) => confirmadas.get(claves.numerica(c)) !== 'prop').map((cuenta) => {
    const lecturas = [...(datos.get(cuenta)?.lecturas ?? []).map((l) => ({ at: l.at, saldo: l.cash })),
      ...vistas.filter((v) => v.cuenta === cuenta && v.saldo !== null).map((v) => ({ at: v.at, saldo: v.saldo! }))].sort((a, b) => a.at.localeCompare(b.at));
    const ultima = lecturas.at(-1);
    return { cuenta, saldoCentavos: ultima ? centavos(ultima.saldo) : null, at: ultima?.at ?? null, confirmada: confirmadas.has(claves.numerica(cuenta)),
      operando: estado.trades.some((t) => t.accountName === cuenta && t.estado !== 'closed') };
  }).sort((a, b) => (b.saldoCentavos ?? 0) - (a.saldoCentavos ?? 0));

  // Con un trade abierto la comisión de entrada ya salió del saldo: recién se compara cuando cierra.
  const enElLibro = estado.libro.at(-1)?.saldoDespuesCentavos ?? null;
  const conLibro = enElLibro === null ? [] : cuentas.filter((c) => estado.cuentasBroker.includes(c.cuenta));
  const diferenciaCentavos = enElLibro === null || conLibro.some((c) => c.operando || c.saldoCentavos === null) ? 0
    : enElLibro - conLibro.reduce((total, c) => total + c.saldoCentavos!, 0);
  const sumar = (lista: typeof cuentas) => lista.reduce((total, c) => total + (c.saldoCentavos ?? 0), 0);
  return { cuentas, diferenciaCentavos, saldoCentavos: sumar(cuentas), /** En cuentas que no operaron desde el punto de partida: el libro no las conoce. */ fueraDelLibroCentavos: sumar(cuentas.filter((c) => !conLibro.includes(c))) };
}

/** Billeteras para elegir en un formulario, y el nombre de las que ya no están. */
export const billeterasParaElegir = ({ contable }: Titular) => contable.billeteras.map(({ id, nombre, activa }) => ({ id, nombre, activa }));

/** Todo lo que muestra la página Broker en un mes: saldo de cada cuenta, la evolución y lo que falta registrar. */
export const brokerDelTitular = async (pool: pg.Pool, usuarioId: string, periodo: string, ahora = new Date()) => armarBroker(await titularDeHoy(pool, usuarioId, ahora), periodo, ahora);

export function armarBroker(titular: Titular, periodo: string, ahora: Date) {
  const cerrados = new Set(titular.contable.cierres.map((c) => c.periodo));
  const { estado } = titular;
  const { cuentas, saldoCentavos, diferenciaCentavos } = saldosDelBroker(titular);
  const decisiones = new Map(titular.decisiones.map((d) => [d.clave, d.datos]));

  const coberturas = new Map(estado.coberturas.map((c) => [claves.cobertura(c), c]));
  // Los trades que dedujo la app por el realizado de Ninja no se corrigen; los que registró el trader, sí.
  const dinero = new Map(estado.dinero.flatMap((m) => [claves.dinero(m), claves.pendiente(m), ...(m.registrado?.tradesCentavos ? [claves.noInformados(m)] : [])].map((clave) => [clave, m] as const)));
  const movimientos = estado.libro.filter((m) => m.tipo !== 'props_sin_broker').map((m) => {
    const c = coberturas.get(m.clave);
    const d = dinero.get(m.clave);
    return {
      clave: m.clave, at: m.fecha, cuenta: m.cuentaBroker!, tipo: m.tipo === 'deposito' || m.tipo === 'retiro' || m.tipo === 'trade_no_informado' ? m.tipo : 'trade' as const,
      detalle: c ? `${c.broker.direccion ?? ''} ${c.broker.quantity} ${c.broker.instrumentos.join(' + ')}`.trim() : null, cuentasProp: c ? c.reparto.length : null,
      resultadoCentavos: m.resultadoCentavos, saldoDespuesCentavos: m.saldoDespuesCentavos,
      /** Movimiento que hay que registrar o que se puede corregir. */
      dinero: d ? { clave: claves.dinero(d), desde: d.desde, totalCentavos: d.efectivoCentavos, registradoCentavos: d.registrado?.dineroCentavos ?? null, pendiente: m.clave === claves.pendiente(d),
        billetera: decisiones.get(claves.dinero(d))?.billetera ?? null, comisionCentavos: decisiones.get(claves.dinero(d))?.comisionCentavos ?? 0 } : null,
    };
  });
  const { resultadoTradesCentavos, depositosCentavos, retirosCentavos } = estado.resumen(periodo);

  return {
    periodo, periodos: [...new Set([periodoDe(ahora), ...movimientos.map((m) => periodoDe(m.at))])].sort().reverse(), cerrado: cerrados.has(periodo), partidaAt: estado.partida?.at ?? null,
    saldoCentavos, cuentas, diferenciaCentavos, billeteras: billeterasParaElegir(titular),
    resultadoTradesCentavos, depositosCentavos, retirosCentavos,
    // Lo que falta registrar se muestra siempre, sea del mes que sea.
    pendientes: movimientos.filter((m) => m.dinero?.pendiente && !cerrados.has(periodoDe(m.at))).reverse(),
    movimientos: movimientos.filter((m) => periodoDe(m.at) === periodo).reverse(),
  };
}

export const cambiarBroker = (usuarioId: string, autorId: string, cambios: readonly CambioDeBroker[], ahora = new Date()) =>
  guardarCambios(usuarioId, autorId, 'cambio_de_broker', cambios, (t, cerrados) =>
    revisarCambiosDeBroker(cambios, { dinero: t.estado.dinero, numericas: cuentasNumericas(t), decisiones: t.decisiones, billeteras: t.contable.billeteras, periodosCerrados: cerrados }), ahora);
