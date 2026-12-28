import { createHash, randomBytes } from 'node:crypto';

/** Un token se entrega una vez y se guarda solo su hash. */
export const nuevoToken = () => randomBytes(32).toString('base64url');
export const hashSecreto = (valor: string) => createHash('sha256').update(valor, 'utf8').digest('hex');
