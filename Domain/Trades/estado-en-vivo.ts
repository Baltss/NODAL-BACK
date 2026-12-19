export type FilaTelemetria = Readonly<{
  account_name: string;
  connection_name: string;
  event_type: "balance" | "execution" | "position";
  id: number;
  instrument: string | null;
  occurred_at: string;
  payload: Record<string, unknown>;
}>;

export type EstadoCuentaEnVivo = Readonly<{
  accountName: string;
  cashValue: number | null;
  connectionName: string;
  cantidadEjecuciones: number;
  ultimoEventoAt: string;
  netLiquidation: number | null;
  posicionesAbiertas: number;
  estado: "open" | "ready" | "settling" | "uncertain" | "waiting";
}>;

const ventanaAsentamientoMs = 10_000;

type CierreTecnico = Readonly<{
  account_name: string;
  connection_name: string;
  opened_at: string;
  flat_at: string | null;
  settled_at: string | null;
  estado: string;
  instrumentos: readonly string[];
}>;

function dinero(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

export function armarEstadoEnVivo(
  filas: readonly FilaTelemetria[],
  now = new Date(),
  trades: readonly CierreTecnico[] = [],
): EstadoCuentaEnVivo[] {
  const grouped = new Map<string, FilaTelemetria[]>();
  for (const fila of filas) {
    const key = `${fila.connection_name}\u0000${fila.account_name}`;
    grouped.set(key, [...(grouped.get(key) ?? []), fila]);
  }

  return [...grouped.values()].map((accountRows) => {
    const ordenadas = [...accountRows].sort((left, right) =>
      left.occurred_at.localeCompare(right.occurred_at) || left.id - right.id,
    );
    const posiciones = new Map<string, { marketPosition: string; quantity: number; occurredAt: string }>();
    let vioPosicionAbierta = false;
    let cantidadEjecuciones = 0;
    let lastFlatAt: string | null = null;
    let lastBalanceAt: string | null = null;
    let cashValue: number | null = null;
    let netLiquidation: number | null = null;

    for (const fila of ordenadas) {
      if (fila.event_type === "execution") cantidadEjecuciones += 1;
      if (fila.event_type === "balance") {
        lastBalanceAt = fila.occurred_at;
        cashValue = dinero(fila.payload.cashValue);
        netLiquidation = dinero(fila.payload.netLiquidation);
      }
      if (fila.event_type === "position" && fila.instrument) {
        const quantity = typeof fila.payload.quantity === "number" ? fila.payload.quantity : 0;
        const marketPosition = typeof fila.payload.marketPosition === "string"
          ? fila.payload.marketPosition
          : "Unknown";
        posiciones.set(fila.instrument, { marketPosition, quantity, occurredAt: fila.occurred_at });
        if (marketPosition !== "Flat" && quantity > 0) vioPosicionAbierta = true;
        if (vioPosicionAbierta && [...posiciones.values()].every((position) =>
          position.marketPosition === "Flat" || position.quantity === 0,
        )) lastFlatAt = fila.occurred_at;
      }
    }

    // El servidor puede confirmar un cierre por las ejecuciones completas cuando falta
    // el aviso Flat. Se muestra ese hecho calculado sin inventar un evento de origen.
    const latestOperation = trades.filter((trade) => trade.account_name === ordenadas[0].account_name &&
      trade.connection_name === ordenadas[0].connection_name)
      .sort((a, b) => Date.parse(b.opened_at) - Date.parse(a.opened_at))[0];
    if (latestOperation?.estado === "closed" && latestOperation.flat_at && latestOperation.settled_at) {
      const opened = Date.parse(latestOperation.opened_at);
      const flat = Date.parse(latestOperation.flat_at);
      for (const [instrument, position] of posiciones) {
        const positionAt = Date.parse(position.occurredAt);
        const hasNewExecution = ordenadas.some((event) => event.event_type === "execution" &&
          event.instrument === instrument && Date.parse(event.occurred_at) > flat);
        if (latestOperation.instrumentos.includes(instrument) && positionAt >= opened && positionAt <= flat && !hasNewExecution) {
          posiciones.set(instrument, { ...position, marketPosition: "Flat", quantity: 0 });
          lastFlatAt = latestOperation.flat_at;
        }
      }
    }
    const posicionesAbiertas = [...posiciones.values()].filter((position) =>
      position.marketPosition !== "Flat" && position.quantity > 0,
    ).length;
    const ultimoEventoAt = ordenadas.at(-1)?.occurred_at ?? now.toISOString();
    let estado: EstadoCuentaEnVivo["estado"] = "waiting";
    if (posicionesAbiertas > 0) estado = "open";
    else if (vioPosicionAbierta && lastFlatAt) {
      const hasPostFlatBalance = Boolean(lastBalanceAt && lastBalanceAt >= lastFlatAt);
      const quietFor = now.getTime() - Date.parse(ultimoEventoAt);
      estado = hasPostFlatBalance && quietFor >= ventanaAsentamientoMs ? "ready" : "settling";
    } else if (cantidadEjecuciones > 0) estado = "uncertain";

    return {
      accountName: ordenadas[0].account_name,
      cashValue,
      connectionName: ordenadas[0].connection_name,
      cantidadEjecuciones,
      ultimoEventoAt,
      netLiquidation,
      posicionesAbiertas,
      estado,
    };
  }).sort((left, right) => right.ultimoEventoAt.localeCompare(left.ultimoEventoAt));
}

