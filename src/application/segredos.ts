/**
 * Segredos: PIN com `scrypt` + sal (nunca em claro), tokens aleatórios (só o hash vai para o banco).
 * Só `node:crypto`, sem dependência nova.
 */
import { createCipheriv, createDecipheriv, createHash, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';

const N = 16384;
const R = 8;
const P = 1;
const TAMANHO = 32;

export function hashPin(pin: string): string {
  const sal = randomBytes(16);
  const h = scryptSync(pin, sal, TAMANHO, { N, r: R, p: P });
  return `scrypt$${N}$${R}$${P}$${sal.toString('base64')}$${h.toString('base64')}`;
}

export function conferirPin(pin: string, guardado: string | null): boolean {
  if (!guardado) return false;
  const [tipo, n, r, p, sal, hash] = guardado.split('$');
  if (tipo !== 'scrypt' || !sal || !hash) return false;
  const esperado = Buffer.from(hash, 'base64');
  const calculado = scryptSync(pin, Buffer.from(sal, 'base64'), esperado.length, { N: Number(n), r: Number(r), p: Number(p) });
  return calculado.length === esperado.length && timingSafeEqual(calculado, esperado);
}

let hashFalso: string | undefined;
/** Gasta o mesmo tempo de uma conferência de verdade (usuário inexistente não pode ser percebido pela demora). */
export function conferenciaFalsa(pin: string): void {
  hashFalso ??= hashPin('000000');
  conferirPin(pin, hashFalso);
}

/** Token opaco de 256 bits, para entregar ao cliente. */
export const novoToken = () => randomBytes(32).toString('base64url');
export const hashToken = (token: string) => createHash('sha256').update(token).digest('hex');

export function iguaisEmTempoConstante(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

/** Cifra um segredo para guardar no banco (AES-256-GCM). A chave vem de um segredo do ambiente, que nunca vai para o banco. */
export function cifrar(texto: string, segredo: string): string {
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', createHash('sha256').update(`logiscan-config:${segredo}`).digest(), iv);
  const corpo = Buffer.concat([c.update(texto, 'utf8'), c.final()]);
  return ['v1', iv.toString('base64'), c.getAuthTag().toString('base64'), corpo.toString('base64')].join('$');
}

/** undefined = foi cifrado com outra chave (o segredo do ambiente mudou) ou está corrompido: peça de novo à pessoa. */
export function decifrar(guardado: string, segredo: string): string | undefined {
  const [v, iv, marca, corpo] = guardado.split('$');
  if (v !== 'v1' || !iv || !marca || !corpo) return undefined;
  try {
    const d = createDecipheriv('aes-256-gcm', createHash('sha256').update(`logiscan-config:${segredo}`).digest(), Buffer.from(iv, 'base64'));
    d.setAuthTag(Buffer.from(marca, 'base64'));
    return Buffer.concat([d.update(Buffer.from(corpo, 'base64')), d.final()]).toString('utf8');
  } catch {
    return undefined;
  }
}
