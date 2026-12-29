import { redondearComoPlanilla, repartirExacto, type LineaDelLibro } from "../Libro/repartir-resultado";
import type { Trade } from "../Trades/armar-trades";

export type TradeClasificado = Trade & Readonly<{
  cuentaId: string | null;
  rol: "broker" | "prop";
  /** Las PCs del titular que vieron esta cuenta. Solo sirven para desempatar. */
  pcs?: readonly string[];
}>;

export type Cobertura = Readonly<{
  broker: TradeClasificado;
  /** Otros trades del broker que son parte de este: órdenes del copiador, o los que sumó el trader. */
  copiador: readonly TradeClasificado[];
  resultadoBrokerEnCentavos: number;
  props: readonly TradeClasificado[];
  /** Cuentas que el trader asignó sin que Ninja informara su trade (PC apagada, por ejemplo). */
  cuentasSinTrade: readonly string[];
  /** Cuánto del resultado le toca a cada cuenta prop: suma exacto. */
  reparto: readonly LineaDelLibro[];
  estado: "conflict" | "ready" | "unmatched";
  /** La decisión del trader que la armó; null si la armó el sistema. */
  manual: Readonly<{ clave: string; motivo: string }> | null;
}>;

/** Un trade del broker todavía abierto y las props que está cubriendo; alguna puede haber cerrado antes. */
export type GrupoEnCurso = Readonly<{ broker: TradeClasificado; props: readonly TradeClasificado[] }>;

// El copiador puede informar la apertura prop algunos segundos después que la
// cobertura aun cuando pertenecen al mismo disparo operativo.
const toleranciaAperturaPorDefectoMs = 20_000;
const toleranciaCierrePorDefectoMs = 2_000;
/**
 * Un trade del broker sin props que abre hasta 15 s después de que terminó un grupo es una orden falsa del
 * copiador. En diciembre de 2026 abrieron a los 0,3 a 2,6 s; el trade a mano más seguido, a los 35 s.
 */
export const ventanaCopiadorMs = 15_000;

function compartenPC(left: TradeClasificado, right: TradeClasificado) {
  return Boolean(left.pcs?.some((pc) => right.pcs?.includes(pc)));
}

function alineadosEnElTiempo(
  left: Trade,
  right: Trade,
  toleranciaAperturaMs: number,
) {
  // Los avisos de cierre pueden llegar tarde; lo que tiene que solaparse son las posiciones.
  const leftEnd = Date.parse(left.planoAt ?? left.ultimoEventoAt);
  const rightEnd = Date.parse(right.planoAt ?? right.ultimoEventoAt);
  if (Math.max(Date.parse(left.abiertoAt), Date.parse(right.abiertoAt)) > Math.min(leftEnd, rightEnd)) return false;
  if (Math.abs(Date.parse(left.abiertoAt) - Date.parse(right.abiertoAt)) <= toleranciaAperturaMs) {
    return true;
  }
  return left.asentadoAt !== null && right.asentadoAt !== null &&
    Math.abs(Date.parse(left.asentadoAt) - Date.parse(right.asentadoAt)) <= toleranciaCierrePorDefectoMs;
}

export function opuestas(left: Trade["direccion"], right: Trade["direccion"]) {
  return (left === "Long" && right === "Short") || (left === "Short" && right === "Long");
}

function instrumentoParaCobertura(instrument: string) {
  const normalized = instrument.trim().toUpperCase().replace(/\s+/g, " ");
  const [root, ...contract] = normalized.split(" ");
  const normalizedRoot = root === "NQ" || root === "MNQ" ? "NQ" : root;
  return [normalizedRoot, ...contract].join(" ");
}

export function instrumentoCompatible(left: Trade, right: Trade) {
  return left.instrumentos.length === 1 &&
    right.instrumentos.length === 1 &&
    instrumentoParaCobertura(left.instrumentos[0]) ===
      instrumentoParaCobertura(right.instrumentos[0]);
}

function encajan(prop: TradeClasificado, broker: TradeClasificado, toleranciaAperturaMs: number) {
  return prop.rol === "prop" && alineadosEnElTiempo(prop, broker, toleranciaAperturaMs) &&
    opuestas(prop.direccion, broker.direccion) && instrumentoCompatible(prop, broker);
}

/**
 * El broker al que pertenece una prop: el único con el que encaja, o si encaja con
 * varios, el único que comparte PC con ella. Si no se puede decidir, es ambigua.
 */
function brokerDeLaProp(prop: TradeClasificado, brokers: readonly TradeClasificado[], toleranciaAperturaMs: number) {
  const candidatos = brokers.filter((broker) => encajan(prop, broker, toleranciaAperturaMs));
  if (candidatos.length <= 1) return { broker: candidatos[0] ?? null, ambigua: false };
  const enSuPC = candidatos.filter((broker) => compartenPC(prop, broker));
  return enSuPC.length === 1 ? { broker: enSuPC[0], ambigua: false } : { broker: null, ambigua: true, candidatos };
}

const cierreDe = (t: Trade) => t.planoAt ?? t.ultimoEventoAt;
const porApertura = (a: Trade, b: Trade) => a.abiertoAt.localeCompare(b.abiertoAt);

/** Trades del broker que abren mientras el anterior de la misma cuenta cierra, o enseguida: no le disputan las props. */
function candidatosDeCopiador(brokers: readonly TradeClasificado[]) {
  const ordenados = [...brokers].sort(porApertura);
  return new Set(ordenados.filter((trade, i) => {
    const anterior = ordenados.slice(0, i).findLast((otro) => otro.accountName === trade.accountName);
    return anterior?.planoAt && trade.abiertoAt > anterior.abiertoAt && Date.parse(trade.abiertoAt) - Date.parse(anterior.planoAt) <= ventanaCopiadorMs;
  }));
}

/**
 * A qué trade principal pertenece cada orden falsa del copiador. Mientras un grupo (broker y sus props) está
 * en trade no se abre otro: un trade del broker sin props que aparece ahí, o enseguida de que cierra el
 * último del grupo, es del copiador.
 */
function ordenesDelCopiador(brokers: readonly TradeClasificado[], propsDe: ReadonlyMap<TradeClasificado, readonly TradeClasificado[]>) {
  const padre = new Map<TradeClasificado, TradeClasificado>();
  const grupo = new Map<string, { principal: TradeClasificado; fin: string }>();
  for (const trade of [...brokers].sort(porApertura)) {
    const actual = grupo.get(trade.accountName);
    if (actual && !propsDe.has(trade) && trade.abiertoAt > actual.principal.abiertoAt && Date.parse(trade.abiertoAt) - Date.parse(actual.fin) <= ventanaCopiadorMs) {
      padre.set(trade, actual.principal);
      if (cierreDe(trade) > actual.fin) actual.fin = cierreDe(trade);
      continue;
    }
    // Una prop trabada abierta no dice cuándo terminó: no estira el grupo.
    const cierres = [trade, ...(propsDe.get(trade) ?? []).filter((p) => p.estado === "closed")].map(cierreDe).sort();
    grupo.set(trade.accountName, { principal: trade, fin: cierres.at(-1)! });
  }
  return padre;
}

export function contarPropsDelBroker(
  trades: readonly TradeClasificado[],
  broker: TradeClasificado,
  toleranciaAperturaMs = toleranciaAperturaPorDefectoMs,
): number {
  const brokers = trades.filter((trade) => trade.rol === "broker");
  return new Set(trades.filter((trade) => trade.rol === "prop"
    && brokerDeLaProp(trade, brokers, toleranciaAperturaMs).broker === broker).map((trade) => trade.accountName)).size;
}

/**
 * Arma el grupo de cada trade del broker con las props del mismo titular, de cualquiera de sus
 * PCs: dirección contraria, mismo instrumento (NQ = MNQ) y posiciones que se solapan en el
 * tiempo. El grupo existe desde que abren, sin esperar que cierren. Cuando el broker cierra ya se
 * sabe cuánto le toca a cada prop y es una cobertura; mientras sigue abierto, va en `enCurso`.
 */
export function emparejarBrokerYProps(
  trades: readonly TradeClasificado[],
  toleranciaAperturaMs = toleranciaAperturaPorDefectoMs,
): { coberturas: Cobertura[]; enCurso: GrupoEnCurso[] } {
  const brokers = trades.filter((trade) => trade.rol === "broker");
  const candidatos = candidatosDeCopiador(brokers);
  const principales = brokers.filter((broker) => !candidatos.has(broker));
  const propsDe = new Map<TradeClasificado, TradeClasificado[]>();
  const ambiguos = new Set<TradeClasificado>();
  // Las props van primero a los trades principales; solo las que sobran pueden ir a
  // un candidato del copiador (un giro real con cobertura propia).
  const asignar = (props: readonly TradeClasificado[], destinos: readonly TradeClasificado[]) => props.filter((prop) => {
    const decision = brokerDeLaProp(prop, destinos, toleranciaAperturaMs);
    if (decision.broker) propsDe.set(decision.broker, [...(propsDe.get(decision.broker) ?? []), prop]);
    if (decision.ambigua) decision.candidatos?.forEach((broker) => ambiguos.add(broker));
    return !decision.broker && !decision.ambigua;
  });
  asignar(asignar(trades.filter((trade) => trade.rol === "prop"), principales), [...candidatos]);
  const cerrados = brokers.filter((trade) => trade.estado === "closed");
  const padreCopiador = ordenesDelCopiador(cerrados, propsDe);
  // Una cuenta prop vista desde dos PCs participa una sola vez.
  const propsUnicas = (broker: TradeClasificado) => {
    const vistas = new Set<string>();
    return (propsDe.get(broker) ?? []).filter((prop) => !vistas.has(prop.accountName) && vistas.add(prop.accountName));
  };

  const enCurso = brokers.filter((broker) => broker.estado !== "closed").map((broker) => ({ broker, props: propsUnicas(broker) }));
  const coberturas = cerrados.filter((broker) => !padreCopiador.has(broker)).map((broker): Cobertura => {
    const copiador = cerrados.filter((trade) => padreCopiador.get(trade) === broker);
    const candidates = propsUnicas(broker);
    const sinResultado = [broker, ...copiador].some((trade) => trade.resultado === null);
    const resultado = sinResultado ? null
      : redondearComoPlanilla([broker, ...copiador].reduce((total, trade) => total + trade.resultado! * 100, 0));
    const conflict = ambiguos.has(broker) || broker.instrumentos.length !== 1 || broker.direccion === null || broker.quantity <= 0;
    if (candidates.length === 0 || resultado === null || conflict) {
      return {
        broker,
        copiador,
        resultadoBrokerEnCentavos: resultado ?? 0,
        props: [],
        cuentasSinTrade: [],
        reparto: [],
        estado: conflict ? "conflict" as const : "unmatched" as const,
        manual: null,
      };
    }

    return {
      broker,
      copiador,
      resultadoBrokerEnCentavos: resultado,
      props: candidates,
      cuentasSinTrade: [],
      reparto: repartirExacto(resultado, candidates.map((trade) => trade.accountName)),
      estado: "ready" as const,
      manual: null,
    };
  });
  return { coberturas, enCurso };
}

export function conflictosDeCuentaBroker(
  trades: readonly TradeClasificado[],
): string[] {
  const active = trades.filter((trade) =>
    trade.rol === "broker" && trade.estado !== "closed",
  );
  const grouped = new Map<string, TradeClasificado[]>();
  for (const trade of active) {
    const key = trade.accountName;
    grouped.set(key, [...(grouped.get(key) ?? []), trade]);
  }
  return [...grouped.entries()]
    .filter(([, accountOperations]) => accountOperations.length > 1)
    .map(([key]) => key);
}

/**
 * Trades prop cerrados sin un trade del broker que abra junto a ellos en ninguna PC
 * (un día operado sin cobertura), agrupados por dirección y hora de apertura. Alcanzan
 * los eventos del propio trade para decidir una vez asentado.
 */
export function buscarPropsSinBroker(
  trades: readonly TradeClasificado[],
  toleranciaAperturaMs = toleranciaAperturaPorDefectoMs,
): TradeClasificado[][] {
  const brokers = trades.filter((trade) => trade.rol === "broker");
  const groups: TradeClasificado[][] = [];
  for (const trade of trades
    .filter((candidate) => candidate.rol === "prop" && candidate.cuentaId && candidate.estado === "closed"
      && !brokers.some((broker) => Math.abs(Date.parse(broker.abiertoAt) - Date.parse(candidate.abiertoAt)) <= toleranciaAperturaMs))
    .sort((left, right) => left.abiertoAt.localeCompare(right.abiertoAt))) {
    const group = groups.find((candidate) => candidate[0].direccion === trade.direccion
      && Math.abs(Date.parse(candidate[0].abiertoAt) - Date.parse(trade.abiertoAt)) <= toleranciaAperturaMs);
    if (group) group.push(trade); else groups.push([trade]);
  }
  return groups;
}
