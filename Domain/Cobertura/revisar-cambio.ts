import type { Decision } from '../Decisiones/aplicar-decisiones';
import { claves, idDeTrade } from '../Incidencias/claves';
import { repartirExacto, type LineaDelLibro } from '../Libro/repartir-resultado';
import { periodoDe } from '../Periodos/periodo';
import { buscadorDeTrades, cierreDe, conciliar, resultadoDeNinja, type Conciliacion } from './conciliar-a-mano';
import { opuestas, instrumentoCompatible, type Cobertura, type TradeClasificado } from './emparejar-broker-y-props';

/** Lo que el trader pide cambiar desde Operaciones. Los trades se nombran por su id (cuenta@apertura). */
export type Cambio =
  /** Arma (o rearma) una conciliación. Sin cuentas prop, deja el trade del broker solo. */
  | Readonly<{ tipo: 'conciliar'; brokers: readonly string[]; props: readonly string[]; cuentas: readonly string[];
    resultadoCentavos: number | null; reparto: readonly LineaDelLibro[] | null; /** Decisión que se está modificando. */ reemplaza: string | null }>
  | Readonly<{ tipo: 'eliminar'; trades: readonly string[] }>
  | Readonly<{ tipo: 'cerrar'; trade: string; resultadoCentavos: number }>
  /** Anula una decisión: la conciliación vuelve a ser automática, o el trade eliminado vuelve. */
  | Readonly<{ tipo: 'deshacer'; clave: string }>;

export type Aviso = Readonly<{ codigo: string; mensaje: string }>;
export type ResumenDeCobertura = Readonly<{ clave: string; abiertoAt: string; cuentaBroker: string; resultadoCentavos: number; estado: Cobertura['estado']; reparto: readonly LineaDelLibro[] }>;
export type Efecto = Readonly<{ /** Es la conciliación que se está editando, no una consecuencia. */ propio: boolean; antes: ResumenDeCobertura | null; despues: ResumenDeCobertura | null }>;
export type Revision = Readonly<{
  /** No se puede guardar. */
  bloqueos: readonly Aviso[];
  /** Se puede guardar si el trader confirma cada uno. */
  avisos: readonly Aviso[];
  efectos: readonly Efecto[];
  decision: Decision | null;
  /** Claves de las decisiones vigentes que este cambio reemplaza. */
  anular: readonly string[];
}>;

/** Trades a más de un minuto entre sí: raro que sean el mismo. */
const LEJOS_MS = 60_000;
/** Sin novedades por una hora: recién ahí un trade abierto se puede cerrar a mano. */
export const UNA_HORA_MS = 3_600_000;
const hora = (iso: string) => new Date(iso).toLocaleString('es-AR', { timeZone: 'America/Argentina/Buenos_Aires', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).replace(',', '');
const plata = (centavos: number) => `US$ ${(centavos / 100).toLocaleString('es-AR', { minimumFractionDigits: 2 })}`;
const lista = (cuentas: readonly string[]) => [...new Set(cuentas)].sort().join(', ');
const trades = (c: Cobertura) => [c.broker, ...c.copiador, ...c.props];
const entero = (v: unknown) => Number.isSafeInteger(v);

/** Milisegundos entre dos trades; 0 si se superponen. */
function separacion(a: TradeClasificado, b: TradeClasificado) {
  const [primero, segundo] = a.abiertoAt <= b.abiertoAt ? [a, b] : [b, a];
  return Math.max(0, Date.parse(segundo.abiertoAt) - Date.parse(cierreDe(primero)));
}

const resumir = (c: Cobertura): ResumenDeCobertura => ({ clave: claves.cobertura(c), abiertoAt: c.broker.abiertoAt,
  cuentaBroker: c.broker.accountName, resultadoCentavos: c.resultadoBrokerEnCentavos, estado: c.estado, reparto: c.reparto });

/**
 * Revisa un cambio antes de guardarlo: arma las coberturas con y sin él, y compara. Lo que
 * muestra es exactamente lo que va a quedar, porque lo calcula el mismo motor.
 */
export function revisarCambio(datos: Readonly<{
  trades: readonly TradeClasificado[]; decisiones: readonly Decision[]; cambio: Cambio; motivo: string;
  /** Meses cerrados (AAAA-MM): no se tocan. */
  periodosCerrados: ReadonlySet<string>;
  /** Estado de cada cuenta prop conocida (viva, quemada…) con una conciliación dada. */
  cuentasCon: (c: Conciliacion) => ReadonlyMap<string, Readonly<{ estado: string; desde: string; hasta: string | null }>>;
}>, ahora = new Date()): Revision {
  const { decisiones, cambio } = datos;
  const bloqueos: Aviso[] = [];
  const avisos: Aviso[] = [];
  const bloquear = (codigo: string, mensaje: string) => { bloqueos.push({ codigo, mensaje }); };
  const avisar = (codigo: string, mensaje: string) => { avisos.push({ codigo, mensaje }); };

  const antes = conciliar(datos.trades, decisiones);
  const buscar = buscadorDeTrades(antes.trades);
  const coberturaDe = new Map(antes.coberturas.flatMap((c) => trades(c).map((t) => [t, c] as const)));
  const nombre = (t: TradeClasificado) => `${t.accountName} (${hora(t.abiertoAt)})`;
  let decision: Decision | null = null;
  const anular = new Set<string>();
  const tocados: TradeClasificado[] = [];

  if (!datos.motivo.trim()) bloquear('SIN_MOTIVO', 'Escribí el motivo del cambio.');

  if (cambio.tipo === 'conciliar') {
    if (cambio.reemplaza !== null) {
      if (decisiones.some((d) => d.clave === cambio.reemplaza && d.solucion === 'conciliar')) anular.add(cambio.reemplaza);
      else bloquear('YA_CAMBIO', 'Esta conciliación cambió mientras la editabas. Cerrá y volvé a abrirla.');
    }
    const elegir = (ids: readonly string[], rol: TradeClasificado['rol']) => [...new Set(ids)].flatMap((id) => {
      const t = buscar(id);
      if (!t) { bloquear(`TRADE_INEXISTENTE:${id}`, `El trade ${id} ya no existe. Cerrá y volvé a abrir.`); return []; }
      if (t.rol !== rol) bloquear(`ROL:${id}`, `${nombre(t)} no es una cuenta ${rol === 'broker' ? 'del broker' : 'prop'}.`);
      if (antes.eliminados.has(t)) bloquear(`ELIMINADO:${id}`, `${nombre(t)} está eliminado. Restauralo primero.`);
      if (t.estado !== 'closed') bloquear(`ABIERTO:${id}`, `${nombre(t)} todavía no cerró.`);
      // Una conciliación hecha a mano manda: solo se la puede deshacer desde ella. Si quedó sola (sin cuentas), se reemplaza.
      tocados.push(t);
      const otra = coberturaDe.get(t);
      if (otra?.manual && otra.manual.clave !== cambio.reemplaza) {
        if (otra.reparto.length) bloquear(`EN_OTRA_MANUAL:${id}`, `${nombre(t)} ya está en la conciliación a mano del trade del ${hora(otra.broker.abiertoAt)}. Sacalo de ahí primero.`);
        else anular.add(otra.manual.clave);
      }
      return [t];
    });
    const brokers = elegir(cambio.brokers, 'broker').sort((a, b) => a.abiertoAt.localeCompare(b.abiertoAt));
    const props = elegir(cambio.props, 'prop');
    const sinTrade = [...new Set(cambio.cuentas)];
    const cuentas = lista([...props.map((p) => p.accountName), ...sinTrade]).split(', ').filter(Boolean);
    const [principal] = brokers;
    if (!principal && !bloqueos.length) bloquear('SIN_BROKER', 'Elegí el trade del broker.');

    if (principal) {
      if (new Set(brokers.map((b) => b.accountName)).size > 1) bloquear('VARIOS_BROKERS', 'Los trades del broker tienen que ser de la misma cuenta.');
      for (const b of brokers.slice(1)) {
        const lejos = Math.min(...brokers.filter((x) => x !== b).map((x) => separacion(x, b)));
        if (lejos > LEJOS_MS) avisar(`LEJOS:${idDeTrade(b)}`, `El trade del broker del ${hora(b.abiertoAt)} está a ${Math.round(lejos / 60_000)} min de los otros. ¿Es parte del mismo?`);
      }
      const conocidas = datos.cuentasCon(antes);
      for (const p of props) {
        const cerca = Math.min(...brokers.map((b) => separacion(b, p)));
        if (cerca > LEJOS_MS) avisar(`LEJOS:${idDeTrade(p)}`, `${nombre(p)} operó a ${Math.round(cerca / 60_000)} min del trade del broker.`);
        if (p.direccion && principal.direccion && !opuestas(p.direccion, principal.direccion)) avisar(`MISMA_DIRECCION:${idDeTrade(p)}`, `${nombre(p)} fue en la misma dirección que el broker (${p.direccion}): no lo cubre.`);
        if (!instrumentoCompatible(p, principal)) avisar(`OTRO_INSTRUMENTO:${idDeTrade(p)}`, `${nombre(p)} operó ${p.instrumentos.join('+')} y el broker ${principal.instrumentos.join('+')}.`);
      }
      for (const cuenta of sinTrade) {
        const vida = conocidas.get(cuenta);
        if (!vida) { bloquear(`CUENTA_DESCONOCIDA:${cuenta}`, `${cuenta} no es una de tus cuentas prop.`); continue; }
        const suyo = antes.trades.find((t) => t.accountName === cuenta && !antes.eliminados.has(t) && separacion(t, principal) === 0);
        if (suyo) { bloquear(`TIENE_TRADE:${cuenta}`, `Ninja sí informó un trade de ${cuenta} a esa hora (${hora(suyo.abiertoAt)}). Elegí ese trade en lugar de la cuenta.`); continue; }
        if (vida.desde > cierreDe(principal)) avisar(`TODAVIA_NO:${cuenta}`, `${cuenta} apareció recién el ${hora(vida.desde)}, después de este trade.`);
        if (vida.hasta && vida.hasta < principal.abiertoAt) avisar(`YA_CERRADA:${cuenta}`, `${cuenta} ya estaba cerrada desde el ${hora(vida.hasta)}.`);
        const enOtra = antes.coberturas.find((c) => c.cuentasSinTrade.includes(cuenta) && c.manual?.clave !== cambio.reemplaza && separacion(c.broker, principal) <= 5 * LEJOS_MS);
        if (enOtra) avisar(`EN_OTRA:${cuenta}`, `${cuenta} también está asignada al trade del ${hora(enOtra.broker.abiertoAt)}. Confirmá que hizo los dos.`);
      }
      const deNinja = resultadoDeNinja(brokers);
      const corregido = cambio.resultadoCentavos !== null && cambio.resultadoCentavos !== deNinja ? cambio.resultadoCentavos : null;
      if (cambio.resultadoCentavos !== null && !entero(cambio.resultadoCentavos)) bloquear('RESULTADO', 'El resultado no es un importe válido.');
      if (deNinja === null && corregido === null) bloquear('SIN_RESULTADO', 'Ninja no informó el resultado de este trade. Escribilo a mano.');
      if (deNinja !== null && corregido !== null) avisar('RESULTADO_DISTINTO', `Ninja informó ${plata(deNinja)} y vos ponés ${plata(corregido)}: el saldo de NODAL se va a apartar ${plata(Math.abs(corregido - deNinja))} del saldo real del broker.`);
      const resultado = corregido ?? deNinja ?? 0;
      const iguales = repartirExacto(resultado, cuentas);
      if (cambio.reparto) {
        const suma = cambio.reparto.reduce((total, l) => total + l.centavos, 0);
        if (!cambio.reparto.every((l) => entero(l.centavos)) || lista(cambio.reparto.map((l) => l.cuenta)) !== lista(cuentas) || cambio.reparto.length !== cuentas.length)
          bloquear('REPARTO', 'El reparto tiene que tener un importe para cada cuenta elegida.');
        else if (suma !== resultado) bloquear('REPARTO_NO_SUMA', `El reparto suma ${plata(suma)} y el resultado es ${plata(resultado)}: ${suma < resultado ? 'faltan' : 'sobran'} ${plata(Math.abs(resultado - suma))}.`);
      }
      const aMano = cambio.reparto && JSON.stringify([...cambio.reparto].sort((a, b) => a.cuenta.localeCompare(b.cuenta))) !== JSON.stringify(iguales) ? cambio.reparto : null;
      decision = { clave: claves.cobertura({ broker: principal }), solucion: 'conciliar', motivo: datos.motivo.trim(),
        datos: { brokers: brokers.map(idDeTrade), props: props.map(idDeTrade), cuentas: sinTrade,
          ...(corregido !== null ? { resultadoCentavos: corregido } : {}), ...(aMano ? { reparto: aMano } : {}) } };

      const actual = coberturaDe.get(principal);
      const ids = (ts: readonly TradeClasificado[]) => ts.map(idDeTrade).sort().join();
      if (!bloqueos.length && actual && ids([actual.broker, ...actual.copiador]) === ids(brokers) && ids(actual.props) === ids(props) && lista(actual.cuentasSinTrade) === lista(sinTrade)
        && actual.resultadoBrokerEnCentavos === resultado && JSON.stringify([...actual.reparto]) === JSON.stringify(aMano ?? iguales)) bloquear('SIN_CAMBIOS', 'No cambiaste nada.');
    }
  } else if (cambio.tipo === 'eliminar') {
    const elegidos = cambio.trades.flatMap((id) => {
      const t = buscar(id);
      if (!t) bloquear(`TRADE_INEXISTENTE:${id}`, `El trade ${id} ya no existe.`);
      else if (antes.eliminados.has(t)) bloquear(`ELIMINADO:${id}`, `${nombre(t)} ya está eliminado.`);
      return t ? [t] : [];
    });
    tocados.push(...elegidos);
    if (!cambio.trades.length) bloquear('SIN_TRADES', 'Elegí qué trade eliminar.');
    const delBroker = resultadoDeNinja(elegidos.filter((t) => t.rol === 'broker')) ?? 0;
    if (delBroker) avisar('SALDO', `Si este trade ocurrió de verdad, el saldo de NODAL se va a apartar ${plata(Math.abs(delBroker))} del saldo real del broker.`);
    if (elegidos.length) decision = { clave: claves.eliminado(idDeTrade(elegidos[0])), solucion: 'eliminar', motivo: datos.motivo.trim(), datos: { trades: elegidos.map(idDeTrade) } };
  } else if (cambio.tipo === 'cerrar') {
    const t = buscar(cambio.trade);
    if (!t) bloquear('TRADE_INEXISTENTE', 'Ese trade ya no existe.');
    else if (t.estado === 'closed') bloquear('YA_CERRO', 'Ese trade ya está cerrado.');
    else if (ahora.getTime() - Date.parse(t.ultimoEventoAt) < UNA_HORA_MS) bloquear('EN_CURSO', 'El trade tuvo novedades en la última hora: puede seguir en curso. Esperá a que Ninja informe el cierre.');
    if (!entero(cambio.resultadoCentavos)) bloquear('RESULTADO', 'Escribí con cuánto cerró.');
    if (t) tocados.push(t);
    if (t) decision = { clave: claves.abierto(t), solucion: 'cerrar_trade', motivo: datos.motivo.trim(), datos: { resultadoCentavos: cambio.resultadoCentavos } };
  } else {
    const d = decisiones.find((x) => x.clave === cambio.clave && ['conciliar', 'eliminar', 'cerrar_trade'].includes(x.solucion));
    if (d) anular.add(d.clave); else bloquear('NO_EXISTE', 'Ese cambio ya se deshizo.');
    if (d?.solucion === 'cerrar_trade' && antes.coberturas.some((c) => c.manual && trades(c).some((t) => claves.abierto(t) === d.clave)))
      bloquear('EN_CONCILIACION', 'Este trade está en una conciliación a mano. Deshacé primero esa conciliación.');
  }

  if (decision && decisiones.some((d) => d.clave === decision.clave)) anular.add(decision.clave);
  const nuevas = [...decisiones.filter((d) => !anular.has(d.clave)), ...(decision ? [decision] : [])];
  const despues = bloqueos.length ? antes : conciliar(datos.trades, nuevas);

  // Consecuencias: todo lo que queda distinto. Lo que no es la conciliación editada pide confirmación.
  const propias = new Set([decision?.solucion === 'conciliar' ? decision.clave : '', cambio.tipo === 'conciliar' ? cambio.reemplaza ?? '' : cambio.tipo === 'deshacer' ? cambio.clave : '']);
  const eliminadas = new Set(cambio.tipo === 'eliminar' ? cambio.trades : []);
  const porClave = (c: Conciliacion) => new Map(c.coberturas.map((x) => [claves.cobertura(x), x]));
  const [viejas, finales] = [porClave(antes), porClave(despues)];
  const efectos: Efecto[] = [];
  for (const clave of new Set([...viejas.keys(), ...finales.keys()])) {
    const [a, d] = [viejas.get(clave), finales.get(clave)];
    const [ra, rd] = [a ? resumir(a) : null, d ? resumir(d) : null];
    if (JSON.stringify(ra) === JSON.stringify(rd)) continue;
    const propio = propias.has(clave) || propias.has(a?.manual?.clave ?? '-') || Boolean(a && eliminadas.has(idDeTrade(a.broker)));
    efectos.push({ propio, antes: ra, despues: rd });
    tocados.push(...[a, d].flatMap((c) => c ? [c.broker] : []));
    if (propio || !ra?.reparto.length) continue;
    const cual = `el trade del broker del ${hora(ra.abiertoAt)} (${plata(ra.resultadoCentavos)})`;
    const quedan = rd?.reparto.map((l) => l.cuenta) ?? [];
    const pierde = lista(ra.reparto.map((l) => l.cuenta).filter((c) => !quedan.includes(c)));
    avisar(`CAMBIA_OTRA:${clave}`, !rd ? `Hoy ${cual} ya está conciliado con ${lista(ra.reparto.map((l) => l.cuenta))}. Esa conciliación se deshace.`
      : !quedan.length ? `${cual[0].toUpperCase()}${cual.slice(1)} pierde ${pierde} y queda sin cobertura.`
      : pierde ? `${cual[0].toUpperCase()}${cual.slice(1)} pierde ${pierde} y se reparte entre ${lista(quedan)}.`
      : `${cual[0].toUpperCase()}${cual.slice(1)} pasa a ${plata(rd.resultadoCentavos)}, entre ${lista(quedan)}.`);
  }
  const sueltas = (c: Conciliacion) => new Set(c.propsSinBroker.flat().map(idDeTrade));
  const yaSueltas = sueltas(antes);
  const nuevasSueltas = [...sueltas(despues)].filter((id) => !yaSueltas.has(id));
  if (nuevasSueltas.length) avisar('QUEDAN_SUELTAS', `Quedan sin trade del broker: ${lista(nuevasSueltas.map((id) => id.slice(0, id.lastIndexOf('@'))))}.`);

  if (cambio.tipo !== 'conciliar' && !bloqueos.length) {
    const [ca, cd] = [datos.cuentasCon(antes), datos.cuentasCon(despues)];
    for (const [cuenta, c] of ca) {
      const nuevo = cd.get(cuenta)?.estado;
      if (nuevo && nuevo !== c.estado) avisar(`ESTADO:${cuenta}`, `${cuenta} pasa de ${c.estado.replaceAll('_', ' ')} a ${nuevo.replaceAll('_', ' ')}.`);
    }
  }

  const cerrado = tocados.map((t) => periodoDe(cierreDe(t))).find((p) => datos.periodosCerrados.has(p));
  if (cerrado) bloquear('PERIODO_CERRADO', `El período ${cerrado} ya está cerrado: sus trades no se modifican.`);

  efectos.sort((x, y) => Number(y.propio) - Number(x.propio));
  return { bloqueos, avisos, efectos, decision, anular: [...anular] };
}
