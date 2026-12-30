import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

// Códigos de seis dígitos que cambian cada 30 segundos (RFC 6238), los de Google Authenticator.
const ALFABETO = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const PASO_MS = 30_000;

const bits = (texto: string) => [...texto].map((c) => ALFABETO.indexOf(c).toString(2).padStart(5, '0')).join('');
const bytes = (base32: string) => Buffer.from((bits(base32).match(/.{8}/g) ?? []).map((b) => parseInt(b, 2)));

/** 160 bits, que en base32 son 32 letras justas. */
export const nuevoSecretoTotp = () => ([...randomBytes(20)].map((b) => b.toString(2).padStart(8, '0')).join('').match(/.{5}/g) ?? []).map((b) => ALFABETO[parseInt(b, 2)]).join('');
export const pasoDe = (ahora: Date) => Math.floor(ahora.getTime() / PASO_MS);

export function codigoTotp(secreto: string, paso: number) {
  const contador = Buffer.alloc(8);
  contador.writeBigUInt64BE(BigInt(paso));
  const firma = createHmac('sha1', bytes(secreto)).update(contador).digest();
  const numero = firma.readUInt32BE(firma[19] & 0xf) & 0x7fffffff;
  return String(numero % 1_000_000).padStart(6, '0');
}

/** El paso del código, si es correcto y posterior al último usado. Acepta el anterior y el siguiente: el reloj del celular puede estar corrido. */
export function verificarTotp(secreto: string, codigo: string, ultimoPaso: number, ahora: Date): number | null {
  if (!/^\d{6}$/.test(codigo)) return null;
  const actual = pasoDe(ahora);
  return [actual - 1, actual, actual + 1].find((p) => p > ultimoPaso && timingSafeEqual(Buffer.from(codigoTotp(secreto, p)), Buffer.from(codigo))) ?? null;
}
