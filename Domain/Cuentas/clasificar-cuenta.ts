import type { CuentaEnInventario } from "./validar-inventario";

export type CuentaDetectada = Readonly<{
  tamanoEnCentavos: number | null;
  accountName: string;
  empresa: string | null;
  codigoEmpresa: string | null;
  connectionName: string;
  vistaPrimeraVezAt: string;
  fase: "Evaluation" | "Funded" | "Live" | null;
  producto: string | null;
  fechaCompraSugerida: string;
  /** "numero": un nombre solo de dígitos puede ser broker o prop; lo confirma el trader. */
  type: "prop" | "numeric" | "simulator" | "unknown";
}>;

type ReglaCuentaProp = Readonly<{
  /** null: el nombre no lo dice; sale del saldo con el que Ninja mostró la cuenta. */
  tamanoEnCentavos: number | null;
  empresa: string;
  codigoEmpresa: string;
  patron: RegExp;
  fase: NonNullable<CuentaDetectada["fase"]>;
  producto: string | null;
}>;

// Los prefijos más específicos deben evaluarse primero. Solo se incluyen
// nomenclaturas confirmadas en la matriz vigente.
const REGLAS_CUENTAS_PROP: readonly ReglaCuentaProp[] = [
  { tamanoEnCentavos: null, empresa: "Lucid", codigoEmpresa: "LUCID", patron: /^LMXF\d+$/, fase: "Funded", producto: "MAXX" },
  { tamanoEnCentavos: null, empresa: "Lucid", codigoEmpresa: "LUCID", patron: /^LMXL\d+$/, fase: "Live", producto: "MAXX" },
  { tamanoEnCentavos: null, empresa: "Lucid", codigoEmpresa: "LUCID", patron: /^LMX\d+$/, fase: "Evaluation", producto: "MAXX" },
  { tamanoEnCentavos: null, empresa: "Lucid", codigoEmpresa: "LUCID", patron: /^LFE\d+$/, fase: "Evaluation", producto: "Flex" },
  { tamanoEnCentavos: null, empresa: "Lucid", codigoEmpresa: "LUCID", patron: /^LFF\d+$/, fase: "Funded", producto: "Flex" },
  { tamanoEnCentavos: null, empresa: "Lucid", codigoEmpresa: "LUCID", patron: /^LFL\d+$/, fase: "Live", producto: "Flex" },
  { tamanoEnCentavos: null, empresa: "My Funded Futures", codigoEmpresa: "MFF", patron: /^MFFUEVRPD[A-Z0-9]+$/, fase: "Evaluation", producto: "Rapid EOD" },
  { tamanoEnCentavos: null, empresa: "My Funded Futures", codigoEmpresa: "MFF", patron: /^MFFUEVREOD\d+$/, fase: "Evaluation", producto: "Rapid EOD" },
  { tamanoEnCentavos: null, empresa: "My Funded Futures", codigoEmpresa: "MFF", patron: /^MFFUSFREOD[A-Z0-9]+$/, fase: "Funded", producto: "Rapid EOD" },
  { tamanoEnCentavos: 5_000_000, empresa: "Topstep", codigoEmpresa: "TOPSTEP", patron: /^50KTC-V2-[A-Z0-9-]+$/, fase: "Evaluation", producto: "Trading Combine" },
  { tamanoEnCentavos: 5_000_000, empresa: "Topstep", codigoEmpresa: "TOPSTEP", patron: /^EXPRESS-V2-CT-[A-Z0-9-]+$/, fase: "Funded", producto: "Express" },
  { tamanoEnCentavos: 5_000_000, empresa: "Topstep", codigoEmpresa: "TOPSTEP", patron: /^TOPX[A-Z0-9-]+$/, fase: "Live", producto: null },
  { tamanoEnCentavos: 5_000_000, empresa: "Funded Futures Family", codigoEmpresa: "FFF", patron: /^FFFUNDED\d{6}$/, fase: "Funded", producto: "Prime 50K" },
  { tamanoEnCentavos: 5_000_000, empresa: "Funded Futures Family", codigoEmpresa: "FFF", patron: /^FFF\d{6}$/, fase: "Evaluation", producto: "Prime 50K" },
  // El nombre no dice si es Growth o Pro, que tienen reglas distintas: lo confirma el trader.
  { tamanoEnCentavos: null, empresa: "FTMO", codigoEmpresa: "FTMO", patron: /^FTMO\d+$/, fase: "Evaluation", producto: null },
  { tamanoEnCentavos: 5_000_000, empresa: "Tradeify", codigoEmpresa: "TRADEFY", patron: /^FTDFYSLX50[A-Z0-9-]*$/, fase: "Funded", producto: "Select Flex" },
  { tamanoEnCentavos: 2_500_000, empresa: "Tradeify", codigoEmpresa: "TRADEFY", patron: /^FTDFYSLX25[A-Z0-9-]*$/, fase: "Funded", producto: "Select Flex" },
  { tamanoEnCentavos: 2_500_000, empresa: "Tradeify", codigoEmpresa: "TRADEFY", patron: /^TDFYSL25[A-Z0-9-]*$/, fase: "Evaluation", producto: "Select" },
  { tamanoEnCentavos: 5_000_000, empresa: "Tradeify", codigoEmpresa: "TRADEFY", patron: /^TDFYSL50[A-Z0-9-]*$/, fase: "Evaluation", producto: "Select" },
  { tamanoEnCentavos: null, empresa: "Take Profit Trader", codigoEmpresa: "TPT", patron: /^TAKEPROFITPRO[A-Z0-9-]*$/, fase: "Funded", producto: "PRO" },
  { tamanoEnCentavos: null, empresa: "Take Profit Trader", codigoEmpresa: "TPT", patron: /^TAKEPROFIT[A-Z0-9-]*$/, fase: "Evaluation", producto: null },
];

/** "LUCID" → "Lucid". */
export const nombreDeEmpresa = (codigo: string) => REGLAS_CUENTAS_PROP.find((r) => r.codigoEmpresa === codigo)?.empresa ?? codigo;

const DIA_ARGENTINO = new Intl.DateTimeFormat("en-CA", { day: "2-digit", month: "2-digit", timeZone: "America/Argentina/Buenos_Aires", year: "numeric" });

function fechaEnBuenosAires(fechaIso: string) {
  const parts = DIA_ARGENTINO.formatToParts(new Date(fechaIso));
  const value = (type: Intl.DateTimeFormatPartTypes) => parts.find((part) => part.type === type)?.value ?? "";
  return `${value("year")}-${value("month")}-${value("day")}`;
}

export function clasificarCuenta(cuenta: CuentaEnInventario, vistaPrimeraVezAt: string): CuentaDetectada {
  const name = cuenta.accountName.trim().toUpperCase();
  const common = { accountName: cuenta.accountName, connectionName: cuenta.connectionName, vistaPrimeraVezAt, fechaCompraSugerida: fechaEnBuenosAires(vistaPrimeraVezAt) };

  // Decisión del titular (24/12/2026): todo lo que diga "sim" o "demo" en la cuenta o en la conexión es simulación y no se toma.
  if (/sim|demo/i.test(cuenta.accountName) || /sim|demo/i.test(cuenta.connectionName))
    return { ...common, tamanoEnCentavos: null, empresa: null, codigoEmpresa: null, fase: null, producto: null, type: "simulator" };

  const rule = REGLAS_CUENTAS_PROP.find((candidate) => candidate.patron.test(name));
  if (rule) return { ...common, tamanoEnCentavos: rule.tamanoEnCentavos, empresa: rule.empresa, codigoEmpresa: rule.codigoEmpresa, fase: rule.fase, producto: rule.producto, type: "prop" };

  // Brokers y algunas prop (Tradeify Live, FTMO) usan solo dígitos: no se adivina.
  if (/^\d+$/.test(name)) return { ...common, tamanoEnCentavos: null, empresa: null, codigoEmpresa: null, fase: null, producto: null, type: "numeric" };
  return { ...common, tamanoEnCentavos: null, empresa: null, codigoEmpresa: null, fase: null, producto: null, type: "unknown" };
}
