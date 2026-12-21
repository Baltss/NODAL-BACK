import { describe, expect, it } from 'vitest';
import { diaDeTrading } from './dia-de-trading';

describe('diaDeTrading', () => {
  it('corta a las 17:00 de Nueva York (19:00 de Argentina en diciembre)', () => {
    expect(diaDeTrading('2026-12-17T21:59:59Z')).toBe('2026-12-17');
    expect(diaDeTrading('2026-12-17T22:00:00Z')).toBe('2026-12-18');
  });
  it('sigue el horario de verano de EE. UU. (corte 21:00 UTC en julio)', () => {
    expect(diaDeTrading('2026-07-15T20:59:59Z')).toBe('2026-07-15');
    expect(diaDeTrading('2026-07-15T21:00:00Z')).toBe('2026-07-16');
  });
});
