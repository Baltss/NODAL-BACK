import type { NinjaTelemetryRow } from "./operation-probe";

export type NinjaTechnicalOperation = Readonly<{
  accountName: string;
  closingBalance: number | null;
  connectionName: string;
  direction: "Long" | "Short" | null;
  executionCount: number;
  flatAt: string | null;
  instruments: readonly string[];
  lastEventAt: string;
  minimumNetLiquidation: number | null;
  minimumNetLiquidationAt: string | null;
  openedAt: string;
  openingBalance: number | null;
  openingEventId: number;
  quantity: number;
  result: number | null;
  settledAt: string | null;
  status: "closed" | "open" | "settling";
  /** Open, but the broker has shown no position since then: closes on its own after a quiet period. */
  quietFlatSince?: string;
}>;

const settlementWindowMs = 10_000;
/** A trade with lost executions closes only after this long with the broker flat. */
export const quietCloseWindowMs = 10 * 60_000;
const openingCorrelationWindowMs = settlementWindowMs;

function numeric(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function settledCashValue(row: NinjaTelemetryRow): number | null {
  if (row.event_type !== "balance") return null;
  const cashValue = numeric(row.payload.cashValue);
  const netLiquidation = numeric(row.payload.netLiquidation);
  if (cashValue === null || row.payload.reconnect === true) return null;
  if (netLiquidation === null) return cashValue;
  // Antes de la apertura Ninja puede descontar comisiones unos milisegundos
  // antes de informar la posición. Conservamos el último saldo realmente plano
  // para que esas comisiones formen parte del resultado de la operación.
  return netLiquidation !== null && netLiquidation > 0 && Math.abs(cashValue - netLiquidation) < 0.005
    ? cashValue
    : null;
}

function isOpenPosition(row: NinjaTelemetryRow) {
  return row.event_type === "position"
    && typeof row.payload.quantity === "number"
    && row.payload.quantity > 0
    && row.payload.marketPosition !== "Flat";
}

function isExplicitClosingExecution(row: NinjaTelemetryRow) {
  if (row.event_type !== "execution") return false;
  const action = typeof row.payload.orderAction === "string"
    ? row.payload.orderAction.toLowerCase()
    : "";
  return action === "sell" || action === "buytocover";
}

function closingActionStartsPosition(
  row: NinjaTelemetryRow,
  rowIndex: number,
  ordered: readonly NinjaTelemetryRow[],
) {
  if (!isExplicitClosingExecution(row) || !row.instrument) return false;
  const occurredAt = Date.parse(row.occurred_at);
  return ordered.slice(rowIndex + 1).some((candidate) => {
    const delay = Date.parse(candidate.occurred_at) - occurredAt;
    // Ninja puede informar ejecución, comisiones, saldos y recién después la
    // posición. Usamos la misma ventana de estabilización del ciclo para no
    // perder los costos previos a la posición por latencia del proveedor.
    if (delay > openingCorrelationWindowMs) return false;
    return delay >= 0 && candidate.instrument === row.instrument && isOpenPosition(candidate);
  });
}

type WorkingOperation = {
  accountName: string;
  /** El saldo inicial salió de una lectura plana real (no de un valor de respaldo). */
  openingObserved: boolean;
  closingBalance: number | null;
  connectionName: string;
  direction: "Long" | "Short" | null;
  executionCount: number;
  fillIds: Set<string>;
  fillNet: Map<string, number>;
  fillsReadable: boolean;
  flatAt: string | null;
  instruments: Set<string>;
  lastFillAt: string | null;
  lastEventAt: string;
  minimumNetLiquidation: number | null;
  minimumNetLiquidationAt: string | null;
  openedAt: string;
  openingBalance: number | null;
  openingEventId: number;
  quantity: number;
  positions: Map<string, boolean>;
  rows: NinjaTelemetryRow[];
  sawOpenPosition: boolean;
};

/** Ninja reports positions late and out of order (copier bursts, slow PCs) and labels
 * orders differently per installation, so each fill counts only by its sign: buys add,
 * sells subtract. Each executionId counts once; an unreadable fill disables recovery. */
function countFill(operation: WorkingOperation, execution: NinjaTelemetryRow) {
  const executionId = typeof execution.payload.executionId === "string" ? execution.payload.executionId : null;
  if (executionId && operation.fillIds.has(executionId)) return;
  if (executionId) operation.fillIds.add(executionId);
  const quantity = numeric(execution.payload.quantity);
  const price = numeric(execution.payload.price);
  const action = String(execution.payload.orderAction ?? "").toLowerCase();
  const sign = action === "buy" || action === "buytocover" ? 1 : action === "sell" || action === "sellshort" ? -1 : 0;
  if (!execution.instrument || sign === 0 || quantity === null || !Number.isSafeInteger(quantity) || quantity <= 0
    || price === null || price <= 0) {
    operation.fillsReadable = false;
    return;
  }
  const net = (operation.fillNet.get(execution.instrument) ?? 0) + sign * quantity;
  operation.fillNet.set(execution.instrument, net);
  if (!operation.lastFillAt || execution.occurred_at >= operation.lastFillAt) operation.lastFillAt = execution.occurred_at;
  // Las ejecuciones son el dato verdadero: abren la posición aunque Ninja no mande el aviso.
  if (net !== 0) {
    operation.sawOpenPosition = true;
    operation.direction ??= sign > 0 ? "Long" : "Short";
    operation.quantity = Math.max(operation.quantity, Math.abs(net));
    operation.flatAt = null;
    operation.closingBalance = null;
  }
}

/** A missing or stale Flat report must not override complete fill evidence. When every
 * instrument nets to zero and a settled zero-P&L balance follows the last fill, the trade
 * is flat exactly as if Ninja had reported it: it settles in the normal window and a later
 * open-position report reopens it. This changes only the derived session. */
function recoverMissingFlat(operation: WorkingOperation, balance: NinjaTelemetryRow) {
  if (operation.flatAt || !operation.sawOpenPosition || !operation.fillsReadable || !operation.lastFillAt) return;
  if ([...operation.fillNet.values()].some((quantity) => quantity !== 0)) return;
  if ([...operation.instruments].some((instrument) => !operation.fillNet.has(instrument))) return;
  const settled = settledCashValue(balance);
  if (numeric(balance.payload.unrealizedProfitLoss) !== 0
    || numeric(balance.payload.netLiquidation) === null || settled === null) return;
  operation.flatAt = operation.lastFillAt;
  operation.closingBalance = settled;
}

/**
 * NinjaTrader sometimes loses the closing executions or Flat of a trade. When
 * every broker reading after the last trading event shows no open position,
 * the trade is flat since the first of them, at the last cash value.
 */
function trailingFlatBalance(operation: WorkingOperation): { since: string; cash: number } | null {
  const readings = trailingFlatReadings(operation);
  return readings ? { since: readings[0].occurred_at, cash: numeric(readings.at(-1)!.payload.cashValue)! } : null;
}

/** Las últimas lecturas de saldo seguidas, sin ejecuciones ni posiciones en medio, en las que el broker está plano. */
function trailingFlatReadings(operation: WorkingOperation): NinjaTelemetryRow[] | null {
  if (!operation.sawOpenPosition) return null;
  const isFlat = (row: NinjaTelemetryRow) => row.event_type === "balance" && numeric(row.payload.unrealizedProfitLoss) === 0
    && numeric(row.payload.cashValue) !== null
    && (row.payload.reconnect === true || numeric(row.payload.cashValue) === numeric(row.payload.netLiquidation));
  let first = operation.rows.length;
  while (first > 0 && isFlat(operation.rows[first - 1])) first -= 1;
  return first < operation.rows.length ? operation.rows.slice(first) : null;
}

/**
 * Un trade al que le falta el aviso de cierre termina cuando el broker queda plano
 * y quieto `quietCloseWindowMs`. Cierra con el saldo de esa ventana: lo que cambie
 * después (un depósito, por ejemplo) ya no es parte del trade.
 */
function quietClose(operation: WorkingOperation, at: number): { flatAt: string; closingBalance: number; settledAt: string } | null {
  const readings = trailingFlatReadings(operation);
  if (!readings) return null;
  const since = Date.parse(readings[0].occurred_at);
  if (at - since < quietCloseWindowMs) return null;
  const inWindow = readings.filter((row) => Date.parse(row.occurred_at) <= since + quietCloseWindowMs);
  return {
    flatAt: readings[0].occurred_at,
    closingBalance: numeric(inWindow.at(-1)!.payload.cashValue)!,
    settledAt: new Date(since + quietCloseWindowMs).toISOString(),
  };
}

/**
 * Al reconectar, Ninja manda lecturas con Net Liquidation en 0 (a veces también el
 * efectivo). Sin efectivo no dicen nada y se descartan. Con efectivo, el efectivo es
 * real pero no se sabe si hay una posición abierta: Net Liquidation queda desconocido
 * y la lectura se marca como de reconexión.
 */
function normalizeReading(row: NinjaTelemetryRow): NinjaTelemetryRow | null {
  if (row.event_type !== "balance") return row;
  const cashValue = numeric(row.payload.cashValue);
  const netLiquidation = numeric(row.payload.netLiquidation);
  if (!cashValue && !netLiquidation) return null;
  if (netLiquidation === 0) return { ...row, payload: { ...row.payload, netLiquidation: null, reconnect: true } };
  return row;
}

function finish(operation: WorkingOperation, settledAt: string | null): NinjaTechnicalOperation {
  const status = settledAt ? "closed" : operation.flatAt ? "settling" : "open";
  const result = operation.openingBalance !== null && operation.closingBalance !== null
    ? Math.round((operation.closingBalance - operation.openingBalance) * 100) / 100
    : null;
  return {
    accountName: operation.accountName,
    closingBalance: operation.closingBalance,
    connectionName: operation.connectionName,
    direction: operation.direction,
    executionCount: operation.executionCount,
    flatAt: operation.flatAt,
    instruments: [...operation.instruments],
    lastEventAt: operation.lastEventAt,
    minimumNetLiquidation: operation.minimumNetLiquidation,
    minimumNetLiquidationAt: operation.minimumNetLiquidationAt,
    openedAt: operation.openedAt,
    openingBalance: operation.openingBalance,
    openingEventId: operation.openingEventId,
    quantity: operation.quantity,
    result,
    settledAt,
    status,
  };
}

type ClosedDirectionCycle = Readonly<{
  direction: "Long" | "Short";
  executions: readonly NinjaTelemetryRow[];
  flatAt: string;
  instrument: string;
  openedAt: string;
  openingEventId: number;
  quantity: number;
}>;

const pointValues: Readonly<Record<string, number>> = {
  ES: 50,
  MES: 5,
  MNQ: 2,
  NQ: 20,
  RTY: 50,
  M2K: 5,
};

function instrumentPointValue(instrument: string): number | null {
  const symbol = instrument.trim().toUpperCase().split(/\s+/u)[0];
  return pointValues[symbol] ?? null;
}

function closedDirectionCycles(rows: readonly NinjaTelemetryRow[]): ClosedDirectionCycle[] {
  const ordered = [...rows].sort((left, right) => left.id - right.id);
  const pendingExecutions = new Map<string, NinjaTelemetryRow[]>();
  const cycles: ClosedDirectionCycle[] = [];
  let active: {
    direction: "Long" | "Short";
    executions: NinjaTelemetryRow[];
    instrument: string;
    openedAt: string;
    openingEventId: number;
    quantity: number;
  } | null = null;

  for (const row of ordered) {
    if (row.event_type === "execution" && row.instrument) {
      pendingExecutions.set(row.instrument, [
        ...(pendingExecutions.get(row.instrument) ?? []),
        row,
      ]);
      continue;
    }
    if (row.event_type !== "position" || !row.instrument) continue;

    const queued = pendingExecutions.get(row.instrument) ?? [];
    pendingExecutions.set(row.instrument, []);
    const direction = row.payload.marketPosition;
    const quantity = numeric(row.payload.quantity) ?? 0;
    if ((direction === "Long" || direction === "Short") && quantity > 0) {
      if (!active) {
        active = {
          direction,
          executions: [...queued],
          instrument: row.instrument,
          openedAt: row.occurred_at,
          openingEventId: row.id,
          quantity,
        };
      } else if (active.instrument === row.instrument) {
        active.executions.push(...queued);
        active.quantity = Math.max(active.quantity, quantity);
      }
      continue;
    }
    if (direction === "Flat" && active?.instrument === row.instrument) {
      active.executions.push(...queued);
      cycles.push({ ...active, flatAt: row.occurred_at });
      active = null;
    }
  }
  return cycles;
}

function splitDirectionReversals(
  operation: NinjaTechnicalOperation,
  rows: readonly NinjaTelemetryRow[],
): NinjaTechnicalOperation[] {
  if (operation.status !== "closed" || operation.openingBalance === null
    || operation.closingBalance === null || operation.result === null
    || operation.instruments.length !== 1) return [operation];

  // Every flat-to-flat cycle is its own trade, in either direction: a re-entry
  // inside the settlement wait (other coverage group, copier burst) must not be
  // merged with the previous trade.
  const cycles = closedDirectionCycles(rows);
  if (cycles.length < 2) return [operation];
  // With late or missing position reports some fills fall outside every cycle; splitting
  // would book their P&L as costs of the other cycles. Keep the aggregate instead.
  const assignedFills = cycles.reduce((total, cycle) => total + cycle.executions.length, 0);
  if (assignedFills !== rows.filter((row) => row.event_type === "execution").length) return [operation];

  const grossCents = cycles.map((cycle) => {
    const pointValue = instrumentPointValue(cycle.instrument);
    if (pointValue === null || cycle.executions.length < 2) return null;
    let bought = 0, sold = 0, boughtValue = 0, soldValue = 0;
    for (const execution of cycle.executions) {
      const price = numeric(execution.payload.price);
      const quantity = numeric(execution.payload.quantity);
      const action = String(execution.payload.orderAction ?? "").toLowerCase();
      if (price === null || quantity === null || quantity <= 0) return null;
      if (action === "buy" || action === "buytocover") { bought += quantity; boughtValue += price * quantity; }
      else if (action === "sell" || action === "sellshort") { sold += quantity; soldValue += price * quantity; }
      else return null;
    }
    // A flat-to-flat cycle buys and sells the same quantity; otherwise keep the aggregate.
    if (bought !== sold) return null;
    return Math.round((soldValue - boughtValue) * pointValue * 100);
  });
  if (grossCents.some((value) => value === null)) return [operation];

  const operationResultCents = Math.round(operation.result * 100);
  const totalGrossCents = grossCents.reduce<number>((total, value) => total + (value ?? 0), 0);
  const totalCostsCents = totalGrossCents - operationResultCents;
  // Sólo se separa cuando el neto puede explicarse como P&L bruto menos costos.
  // Ante telemetría incompleta se conserva el agregado para evitar inventar saldos.
  if (totalCostsCents < 0) return [operation];

  const weights = cycles.map((cycle) => cycle.executions.reduce((total, execution) =>
    total + (numeric(execution.payload.quantity) ?? 0), 0));
  const totalWeight = weights.reduce((total, weight) => total + weight, 0);
  if (totalWeight <= 0) return [operation];

  let allocatedCostsCents = 0;
  let runningBalanceCents = Math.round(operation.openingBalance * 100);
  return cycles.map((cycle, index) => {
    const costCents = index === cycles.length - 1
      ? totalCostsCents - allocatedCostsCents
      : Math.round(totalCostsCents * weights[index] / totalWeight);
    allocatedCostsCents += costCents;
    const resultCents = (grossCents[index] ?? 0) - costCents;
    const openingBalanceCents = runningBalanceCents;
    runningBalanceCents += resultCents;
    const containsMinimum = operation.minimumNetLiquidationAt !== null
      && operation.minimumNetLiquidationAt >= cycle.openedAt
      && operation.minimumNetLiquidationAt <= cycle.flatAt;
    return {
      accountName: operation.accountName,
      closingBalance: runningBalanceCents / 100,
      connectionName: operation.connectionName,
      direction: cycle.direction,
      executionCount: cycle.executions.length,
      flatAt: cycle.flatAt,
      instruments: [cycle.instrument],
      lastEventAt: cycle.flatAt,
      minimumNetLiquidation: containsMinimum ? operation.minimumNetLiquidation : null,
      minimumNetLiquidationAt: containsMinimum ? operation.minimumNetLiquidationAt : null,
      openedAt: cycle.openedAt,
      openingBalance: openingBalanceCents / 100,
      openingEventId: cycle.openingEventId,
      quantity: cycle.quantity,
      result: resultCents / 100,
      settledAt: operation.settledAt,
      status: "closed" as const,
    };
  });
}

function finishAndSplit(operation: WorkingOperation, settledAt: string | null) {
  return splitDirectionReversals(finish(operation, settledAt), operation.rows);
}

/** No hay ninguna ejecución ni posición en el intervalo que sigue a la fila. */
function quietAfter(rows: readonly NinjaTelemetryRow[], index: number, windowMs: number) {
  const until = Date.parse(rows[index].occurred_at) + windowMs;
  for (let next = index + 1; next < rows.length && Date.parse(rows[next].occurred_at) < until; next += 1)
    if (rows[next].event_type !== "balance") return false;
  return true;
}

export function buildNinjaTechnicalOperations(
  rows: readonly NinjaTelemetryRow[],
  now = new Date(),
  fallbackOpeningBalance: number | null = null,
): NinjaTechnicalOperation[] {
  const ordered = rows.map(normalizeReading).filter((row) => row !== null).sort((left, right) =>
    left.occurred_at.localeCompare(right.occurred_at) || left.id - right.id,
  );
  const operations: NinjaTechnicalOperation[] = [];
  let previousBalance: number | null = fallbackOpeningBalance;
  let previousObserved = false;
  let current: WorkingOperation | null = null;

  for (let rowIndex = 0; rowIndex < ordered.length; rowIndex += 1) {
    const row = ordered[rowIndex];
    const rowTime = Date.parse(row.occurred_at);
    if (current?.flatAt && current.closingBalance !== null
      && rowTime - Date.parse(current.lastEventAt) >= settlementWindowMs) {
      const settledAt = new Date(Date.parse(current.lastEventAt) + settlementWindowMs).toISOString();
      previousBalance = current.closingBalance;
      previousObserved = true;
      operations.push(...finishAndSplit(current, settledAt));
      current = null;
    }
    const quiet = current && !current.flatAt ? quietClose(current, rowTime) : null;
    if (current && quiet) {
      previousBalance = trailingFlatBalance(current)!.cash;
      previousObserved = true;
      operations.push(...finishAndSplit({ ...current, flatAt: quiet.flatAt, closingBalance: quiet.closingBalance }, quiet.settledAt));
      current = null;
    }

    if (!current && row.event_type === "balance") {
      // Una reconexión con la posición ya abierta trae enseguida su aviso de posición:
      // ese efectivo ya tiene descontada la comisión de entrada y no es el saldo previo.
      const reconnectAtRest = row.payload.reconnect === true && quietAfter(ordered, rowIndex, settlementWindowMs);
      const settled = reconnectAtRest ? numeric(row.payload.cashValue) : settledCashValue(row);
      if (settled !== null) previousObserved = true;
      previousBalance = settled ?? previousBalance ?? numeric(row.payload.cashValue);
      continue;
    }
    if (!current && isExplicitClosingExecution(row)
      && !closingActionStartsPosition(row, rowIndex, ordered)) continue;
    if (!current && row.event_type !== "execution" && !isOpenPosition(row)) continue;

    if (!current) {
      current = {
        accountName: row.account_name,
        closingBalance: null,
        connectionName: row.connection_name,
        direction: null,
        executionCount: 0,
        fillIds: new Set<string>(),
        fillNet: new Map<string, number>(),
        fillsReadable: true,
        flatAt: null,
        instruments: new Set<string>(),
        lastEventAt: row.occurred_at,
        lastFillAt: null,
        minimumNetLiquidation: null,
        minimumNetLiquidationAt: null,
        openedAt: row.occurred_at,
        openingBalance: previousBalance,
        openingObserved: previousObserved,
        openingEventId: row.id,
        quantity: 0,
        positions: new Map<string, boolean>(),
        rows: [],
        sawOpenPosition: false,
      };
    }

    current.rows.push(row);
    current.lastEventAt = row.occurred_at;
    if (row.instrument) current.instruments.add(row.instrument);
    if (row.event_type === "execution") {
      current.executionCount += 1;
      countFill(current, row);
    }

    if (row.event_type === "position" && row.instrument) {
      const open = isOpenPosition(row);
      current.positions.set(row.instrument, open);
      if (open) {
        const direction = row.payload.marketPosition;
        if (direction === "Long" || direction === "Short") {
          current.direction ??= direction;
        }
        current.quantity = Math.max(current.quantity, Number(row.payload.quantity));
        current.sawOpenPosition = true;
        current.flatAt = null;
        current.closingBalance = null;
      } else if (current.sawOpenPosition && [...current.positions.values()].every((value) => !value)) {
        current.flatAt = row.occurred_at;
      }
    }

    if (row.event_type === "balance") {
      const cashValue = numeric(row.payload.cashValue);
      const netLiquidation = numeric(row.payload.netLiquidation);
      const unrealizedProfitLoss = numeric(row.payload.unrealizedProfitLoss);
      const fillsOpen = [...current.fillNet.values()].some((quantity) => quantity !== 0)
        || (!current.fillsReadable && current.executionCount > 0);
      if (!current.openingObserved && current.positions.size === 0 && fillsOpen && netLiquidation !== null && unrealizedProfitLoss === 0) {
        // Algunos proveedores descuentan la comisión de entrada antes de emitir
        // la primera posición. En ese instante el Net Liquidation todavía conserva
        // el saldo anterior al trade y es una referencia más completa que CashValue.
        current.openingBalance = current.openingBalance === null
          ? netLiquidation
          : Math.max(current.openingBalance, netLiquidation);
      }
      if (netLiquidation !== null && (current.minimumNetLiquidation === null || netLiquidation < current.minimumNetLiquidation)) {
        current.minimumNetLiquidation = netLiquidation;
        current.minimumNetLiquidationAt = row.occurred_at;
      }
      recoverMissingFlat(current, row);
      if (current.flatAt && row.occurred_at >= current.flatAt) current.closingBalance = cashValue;
    }
  }

  if (current) {
    const quiet = current.flatAt ? null : quietClose(current, now.getTime());
    if (quiet) {
      operations.push(...finishAndSplit({ ...current, flatAt: quiet.flatAt, closingBalance: quiet.closingBalance }, quiet.settledAt));
      return operations;
    }
    const quietFlat = current.flatAt ? null : trailingFlatBalance(current);
    if (quietFlat) {
      operations.push(...finishAndSplit(current, null).map((operation) => ({ ...operation, quietFlatSince: quietFlat.since })));
      return operations;
    }
    const quietFor = now.getTime() - Date.parse(current.lastEventAt);
    const settledAt = current.flatAt && current.closingBalance !== null && quietFor >= settlementWindowMs
      ? new Date(Date.parse(current.lastEventAt) + settlementWindowMs).toISOString()
      : null;
    operations.push(...finishAndSplit(current, settledAt));
  }

  return operations;
}
