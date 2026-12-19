import { MOTIVOS_DE_BLOQUEO, type CodigoBloqueo } from "./controles-antes-del-libro";

/** Lo que el trader puede hacer con un movimiento; cada opción lleva a un lugar del editor. */
export type Solucion = "justify" | "accounts" | "broker" | "result" | "opening" | "close_trade";

export type Incidencia = Readonly<{ titulo: string; porQue: string; soluciones: readonly Solucion[] }>;

/** La situación del movimiento de la que salen las incidencias. No se guarda nada de ellas. */
export type DatosIncidencia = Readonly<{
  repartoPendiente: boolean;
  motivoBloqueo: string | null;
  diferenciaCentavos: number | null;
  sinCobertura: boolean;
  estadoSesion: string | null;
  motivoProblemaSincronizacion?: string | null;
}>;

const dinero = (cents: number) =>
  new Intl.NumberFormat("es-AR", { currency: "USD", style: "currency" }).format(Math.abs(cents) / 100);

/** Recupera el código del motivo de bloqueo a partir de su texto guardado. */
export function codigoDeBloqueo(motivo: string | null): CodigoBloqueo | null {
  if (!motivo) return null;
  const entry = (Object.entries(MOTIVOS_DE_BLOQUEO) as [CodigoBloqueo, string][])
    .find(([, text]) => motivo.startsWith(text));
  return entry?.[0] ?? null;
}

const ACCOUNTS: Incidencia = {
  titulo: "Faltan las cuentas prop",
  porQue: "NODAL no pudo saber con qué cuentas prop se hizo este trade.",
  soluciones: ["accounts", "broker"],
};

const BALANCE: Incidencia = {
  titulo: "El resultado no coincide con el saldo",
  porQue: "El saldo del broker y el resultado del trade no cierran, y NinjaTrader no informó cuánto ganó el trade.",
  soluciones: ["result"],
};

const POR_MOTIVO: Partial<Record<CodigoBloqueo, Incidencia>> = {
  batch_conflict: { ...ACCOUNTS, porQue: "Más de un grupo de cuentas prop coincide con este trade." },
  batch_unmatched: ACCOUNTS,
  no_members: ACCOUNTS,
  members_missing: { ...ACCOUNTS, porQue: "Alguna cuenta prop del trade no está registrada en NODAL." },
  phase_missing: { titulo: "Falta la fase", porQue: "Una cuenta del trade no tiene definida su vuelta.", soluciones: ["accounts"] },
  company_mismatch: { titulo: "Cuentas de empresas distintas", porQue: "Un movimiento sólo puede tener cuentas de una empresa.", soluciones: ["accounts"] },
  period_mismatch: { titulo: "Cuentas de períodos distintos", porQue: "Todas las cuentas deben ser del período del movimiento.", soluciones: ["accounts"] },
  member_distribution_mismatch: { titulo: "El reparto no cierra", porQue: "La suma por cuenta no coincide con el resultado.", soluciones: ["accounts"] },
  members_unsettled: {
    titulo: "Hay cuentas prop sin cerrar",
    porQue: "NinjaTrader todavía no informó el cierre de alguna cuenta prop de este trade.",
    soluciones: ["close_trade", "accounts"],
  },
  technical_balance_missing: {
    titulo: "Faltan los saldos del trade",
    porQue: "NinjaTrader no informó el saldo inicial o final del broker.",
    soluciones: ["close_trade", "result"],
  },
  broker_balance_mismatch: BALANCE,
  broker_result_conflict: BALANCE,
  broker_result_mismatch: BALANCE,
  initial_broker_balance_missing: {
    titulo: "Falta el punto de partida",
    porQue: "Sin el saldo inicial del broker no se puede encadenar este trade.",
    soluciones: ["opening"],
  },
};

/** Todos los problemas del movimiento, cada uno con al menos una salida. */
export function incidenciasDelMovimiento(input: DatosIncidencia): Incidencia[] {
  const incidents: Incidencia[] = [];
  const code = codigoDeBloqueo(input.motivoBloqueo);
  const known = code ? POR_MOTIVO[code] : undefined;
  // Una diferencia solo importa en un movimiento con problema; un trade limpio no se cuestiona.
  const troubled = code !== null || Boolean(input.motivoProblemaSincronizacion) || input.sinCobertura || input.repartoPendiente;
  if (input.diferenciaCentavos && troubled) {
    incidents.push({
      titulo: "El saldo del broker no coincide",
      porQue: `Hay ${dinero(input.diferenciaCentavos)} que ${input.diferenciaCentavos > 0 ? "entraron al" : "salieron del"} broker y este trade no explica.`,
      soluciones: ["justify", "result"],
    });
  }
  // Un bloqueo de saldo se resuelve con la diferencia calculada: se muestra arriba, o es 0 una vez justificada.
  if (known && !(known === BALANCE && input.diferenciaCentavos !== null)) incidents.push(known);
  else if (input.sinCobertura || input.repartoPendiente) incidents.push(ACCOUNTS);
  if (input.estadoSesion && input.estadoSesion !== "closed") {
    incidents.push({
      titulo: "El trade sigue abierto",
      porQue: "NinjaTrader no informó el cierre del trade del broker.",
      soluciones: ["close_trade"],
    });
  }
  return incidents.filter((incident, index) => incidents.indexOf(incident) === index);
}
