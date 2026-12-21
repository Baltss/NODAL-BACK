import { describe, expect, it } from 'vitest';
import { periodoDe } from './periodo';

describe('periodoDe', () => {
  it('el período cierra el último día del mes a las 23:59 de Buenos Aires', () => {
    expect(periodoDe('2027-01-01T02:59:59Z')).toBe('2026-12');
    expect(periodoDe('2027-01-01T03:00:00Z')).toBe('2027-01');
  });
});
