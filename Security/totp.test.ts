import { describe, expect, it } from 'vitest';
import { codigoTotp, nuevoSecretoTotp, pasoDe, verificarTotp } from './totp';

const SECRETO = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ'; // "12345678901234567890", el de los ejemplos de la RFC 6238

describe('código del celular', () => {
  it('da los códigos de la norma', () => {
    const casos: [number, string][] = [[59, '287082'], [1111111109, '081804'], [1234567890, '005924'], [2000000000, '279037'], [20000000000, '353130']];
    for (const [segundos, codigo] of casos) expect(codigoTotp(SECRETO, pasoDe(new Date(segundos * 1000)))).toBe(codigo);
  });
  it('acepta un reloj corrido hasta 30 segundos, y ningún código dos veces', () => {
    const ahora = new Date('2026-12-30T12:00:00Z');
    const paso = pasoDe(ahora);
    for (const p of [paso - 1, paso, paso + 1]) expect(verificarTotp(SECRETO, codigoTotp(SECRETO, p), 0, ahora)).toBe(p);
    for (const p of [paso - 2, paso + 2]) expect(verificarTotp(SECRETO, codigoTotp(SECRETO, p), 0, ahora)).toBeNull();
    expect(verificarTotp(SECRETO, codigoTotp(SECRETO, paso), paso, ahora)).toBeNull();
    for (const malo of ['', '12345', '1234567', 'abcdef', '１２３４５６']) expect(verificarTotp(SECRETO, malo, 0, ahora)).toBeNull();
  });
  it('cada secreto es distinto y lo entiende la app del celular', () => {
    const [a, b] = [nuevoSecretoTotp(), nuevoSecretoTotp()];
    expect(a).toMatch(/^[A-Z2-7]{32}$/);
    expect(a).not.toBe(b);
  });
});
