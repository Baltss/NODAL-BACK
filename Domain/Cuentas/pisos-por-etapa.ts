import { reglaDePiso, type DatosDePiso } from './reglas-de-piso';

/** El piso de hoy según la etapa que diga el trader. Donde la etapa no alcanza, hay que copiarlo de la firma. */
export type PisosPorEtapa = Readonly<{
  /** Etapas en las que el piso es exacto. */
  exactos: Readonly<Record<number, number>>;
  /** En cualquier otra; null: no se puede saber. */
  otras: number | null;
  /** Entre qué importes puede estar el que se copia. */
  minimoCentavos: number;
  maximoCentavos: number;
}>;

/**
 * En la primera etapa no hubo cierres; en la segunda hubo uno solo, y es el saldo con el que empieza el día. Más adelante
 * pudo haber un cierre mejor que el saldo de hoy: el piso solo se sabe si ya no puede subir, o si la app siguió la cuenta desde el principio.
 */
export function pisosPorEtapa(cuenta: DatosDePiso, saldoDelDiaCentavos: number, seguida: Readonly<{ etapa: number; mejorCierreCentavos: number }> | null = null): PisosPorEtapa {
  const regla = reglaDePiso(cuenta);
  if (!regla) return { exactos: {}, otras: null, minimoCentavos: 1, maximoCentavos: saldoDelDiaCentavos };
  const segunSaldo = regla.pisoSegunCierres(Math.max(cuenta.saldoInicialCentavos, saldoDelDiaCentavos));
  return {
    exactos: { ...(seguida && { [seguida.etapa]: regla.pisoSegunCierres(seguida.mejorCierreCentavos) }), 1: regla.pisoSegunCierres(cuenta.saldoInicialCentavos), 2: segunSaldo },
    otras: regla.estaFijo(saldoDelDiaCentavos) ? segunSaldo : null,
    minimoCentavos: cuenta.saldoInicialCentavos - regla.drawdownCentavos,
    maximoCentavos: Math.min(regla.pisoMaximoCentavos, saldoDelDiaCentavos),
  };
}

export const pisoDeEtapa = (pisos: PisosPorEtapa, etapa: number): number | null => pisos.exactos[etapa] ?? pisos.otras;
