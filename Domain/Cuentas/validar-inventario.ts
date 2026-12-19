export type CuentaEnInventario = Readonly<{
  /** Origen agregado por el servidor; normalizarInventario descarta lo que mande el cliente. */
  nodalTestPhysicalConnectorId?: string;
  accountName: string;
  cashValue: number | null;
  connectionName: string;
  connectionStatus: string;
  netLiquidation: number | null;
  providerName: string;
  realizedProfitLoss: number | null;
  totalCashBalance: number | null;
  unrealizedProfitLoss: number | null;
}>;

export type Inventario = Readonly<{
  accounts: readonly CuentaEnInventario[];
  eventId: string;
  kind: "inventory_snapshot";
  observedAt: string;
}>;

const maximoCuentas = 500;
const largoMaximoTexto = 160;

function esTexto(value: unknown) {
  return typeof value === "string" && value.length > 0 && value.length <= largoMaximoTexto;
}

function esDinero(value: unknown): value is number | null {
  return value === null || (typeof value === "number" && Number.isFinite(value));
}

function esCuenta(value: unknown): value is CuentaEnInventario {
  if (!value || typeof value !== "object") return false;

  const cuenta = value as Record<string, unknown>;
  return (
    esTexto(cuenta.accountName) &&
    esTexto(cuenta.connectionName) &&
    esTexto(cuenta.connectionStatus) &&
    esTexto(cuenta.providerName) &&
    esDinero(cuenta.cashValue) &&
    esDinero(cuenta.netLiquidation) &&
    esDinero(cuenta.realizedProfitLoss) &&
    esDinero(cuenta.totalCashBalance) &&
    esDinero(cuenta.unrealizedProfitLoss)
  );
}

export function esInventario(value: unknown): value is Inventario {
  if (!value || typeof value !== "object") return false;

  const payload = value as Record<string, unknown>;
  return (
    payload.kind === "inventory_snapshot" &&
    esTexto(payload.eventId) &&
    esTexto(payload.observedAt) && Number.isFinite(Date.parse(payload.observedAt as string)) &&
    Array.isArray(payload.accounts) &&
    payload.accounts.length <= maximoCuentas &&
    payload.accounts.every(esCuenta)
  );
}

export function resumenDelInventario(snapshot: Inventario) {
  return {
    cantidadCuentas: snapshot.accounts.length,
    cantidadConexiones: new Set(snapshot.accounts.map((cuenta) => cuenta.connectionName)).size,
  };
}

/** Solo los campos del contrato del conector pasan a la base, al ruteo y al diagnóstico. */
export function normalizarInventario(snapshot: Inventario): Inventario {
  return {
    kind: snapshot.kind, eventId: snapshot.eventId, observedAt: snapshot.observedAt,
    accounts: snapshot.accounts.map((cuenta) => ({
      accountName: cuenta.accountName, connectionName: cuenta.connectionName,
      connectionStatus: cuenta.connectionStatus, providerName: cuenta.providerName,
      cashValue: cuenta.cashValue, netLiquidation: cuenta.netLiquidation,
      totalCashBalance: cuenta.totalCashBalance, realizedProfitLoss: cuenta.realizedProfitLoss,
      unrealizedProfitLoss: cuenta.unrealizedProfitLoss,
    })),
  };
}
