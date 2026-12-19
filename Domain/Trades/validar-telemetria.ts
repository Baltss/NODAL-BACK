export type EventoEjecucion = Readonly<{
  accountName: string;
  connectionName: string;
  eventId: string;
  executionId: string;
  instrument: string;
  kind: "execution";
  marketPosition: string;
  occurredAt: string;
  orderAction: string;
  orderId: string;
  price: number;
  providerName: string;
  quantity: number;
}>;

export type EventoPosicion = Readonly<{
  accountName: string;
  averagePrice: number;
  connectionName: string;
  eventId: string;
  instrument: string;
  kind: "position";
  marketPosition: string;
  occurredAt: string;
  providerName: string;
  quantity: number;
}>;

export type EventoSaldo = Readonly<{
  accountName: string;
  cashValue: number | null;
  connectionName: string;
  eventId: string;
  kind: "balance";
  netLiquidation: number | null;
  occurredAt: string;
  providerName: string;
  realizedProfitLoss: number | null;
  totalCashBalance: number | null;
  unrealizedProfitLoss: number | null;
}>;

export type EventoTelemetria =
  | EventoEjecucion
  | EventoPosicion
  | EventoSaldo;

export type LoteTelemetria = Readonly<{
  batchId: string;
  events: readonly EventoTelemetria[];
  kind: "trade_telemetry_batch";
  observedAt: string;
}>;

const maximoEventos = 100;
const largoMaximoTexto = 160;

function esTexto(value: unknown): value is string {
  return typeof value === "string" && value.length > 0 && value.length <= largoMaximoTexto;
}

function esFechaHora(value: unknown): value is string {
  return esTexto(value) && Number.isFinite(Date.parse(value));
}

function esNumero(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function esDinero(value: unknown): value is number | null {
  return value === null || esNumero(value);
}

function tieneCamposComunes(event: Record<string, unknown>) {
  return esTexto(event.eventId)
    && esFechaHora(event.occurredAt)
    && esTexto(event.accountName)
    && esTexto(event.connectionName)
    && esTexto(event.providerName);
}

function esEvento(value: unknown): value is EventoTelemetria {
  if (!value || typeof value !== "object") return false;
  const event = value as Record<string, unknown>;
  if (!tieneCamposComunes(event)) return false;

  if (event.kind === "position") {
    return esTexto(event.instrument)
      && esTexto(event.marketPosition)
      && esNumero(event.averagePrice)
      && Number.isInteger(event.quantity)
      && Number(event.quantity) >= 0;
  }
  if (event.kind === "execution") {
    return esTexto(event.instrument)
      && esTexto(event.marketPosition)
      && esTexto(event.executionId)
      && esTexto(event.orderId)
      && esTexto(event.orderAction)
      && esNumero(event.price)
      && Number.isInteger(event.quantity)
      && Number(event.quantity) > 0;
  }
  if (event.kind === "balance") {
    return esDinero(event.cashValue)
      && esDinero(event.netLiquidation)
      && esDinero(event.totalCashBalance)
      && esDinero(event.realizedProfitLoss)
      && esDinero(event.unrealizedProfitLoss);
  }
  return false;
}

export function esLoteTelemetria(value: unknown): value is LoteTelemetria {
  if (!value || typeof value !== "object") return false;
  const payload = value as Record<string, unknown>;
  return payload.kind === "trade_telemetry_batch"
    && esTexto(payload.batchId)
    && esFechaHora(payload.observedAt)
    && Array.isArray(payload.events)
    && payload.events.length > 0
    && payload.events.length <= maximoEventos
    && payload.events.every(esEvento);
}

/** Descarta campos desconocidos, incluidos ids de dueño o destino que mande el cliente. */
export function normalizarLoteTelemetria(batch: LoteTelemetria): LoteTelemetria {
  return {
    kind: batch.kind, batchId: batch.batchId, observedAt: batch.observedAt,
    events: batch.events.map((event): EventoTelemetria => {
      const common = {
        eventId: event.eventId, occurredAt: event.occurredAt, accountName: event.accountName,
        connectionName: event.connectionName, providerName: event.providerName,
      };
      if (event.kind === "balance") return {
        ...common, kind: event.kind, cashValue: event.cashValue, netLiquidation: event.netLiquidation,
        totalCashBalance: event.totalCashBalance, realizedProfitLoss: event.realizedProfitLoss,
        unrealizedProfitLoss: event.unrealizedProfitLoss,
      };
      if (event.kind === "position") return {
        ...common, kind: event.kind, instrument: event.instrument, marketPosition: event.marketPosition,
        averagePrice: event.averagePrice, quantity: event.quantity,
      };
      return {
        ...common, kind: event.kind, instrument: event.instrument, marketPosition: event.marketPosition,
        executionId: event.executionId, orderId: event.orderId, orderAction: event.orderAction,
        price: event.price, quantity: event.quantity,
      };
    }),
  };
}

