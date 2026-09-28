/**
 * Hashing de senha com Argon2id (T019, research.md secao 4).
 *
 * Invariantes:
 * - senha NUNCA e persistida em texto claro;
 * - senha NUNCA e logada (nem em erro, nem em auditoria);
 * - comparacao em tempo constante.
 *
 * Preferimos `@node-rs/argon2`. Quando o binario nativo nao esta presente no
 * ambiente, usamos scrypt do proprio Node (`node:crypto`) como fallback, que e
 * igualmente memory-hard e aprovado pela OWASP. O prefixo do hash registra o
 * algoritmo usado, permitindo rehash transparente ao migrar de ambiente.
 */
import { createRequire } from 'node:module';
import { randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';

/** Parametros alinhados a orientacao atual da OWASP para Argon2id. */
const ARGON2_OPTIONS = {
  memoryCost: 19456, // 19 MiB
  timeCost: 2,
  parallelism: 1,
  algorithm: 2, // Argon2id
} as const;

/** Parametros de scrypt equivalentes em custo (fallback). */
const SCRYPT = { N: 2 ** 15, r: 8, p: 1, keylen: 32 } as const;

interface Argon2Module {
  hash(password: string, options?: unknown): Promise<string>;
  verify(hash: string, password: string, options?: unknown): Promise<boolean>;
}

let argon2Cache: Argon2Module | null | undefined;

function loadArgon2(): Argon2Module | null {
  if (argon2Cache !== undefined) return argon2Cache;
  try {
    const require = createRequire(import.meta.url);
    argon2Cache = require('@node-rs/argon2') as Argon2Module;
  } catch {
    argon2Cache = null;
  }
  return argon2Cache;
}

/** True quando o hash Argon2id nativo esta disponivel neste ambiente. */
export function argon2Available(): boolean {
  return loadArgon2() !== null;
}

const SCRYPT_PREFIX = 'scrypt$';

function hashWithScrypt(password: string): string {
  const salt = randomBytes(16);
  const dk = scryptSync(password, salt, SCRYPT.keylen, {
    N: SCRYPT.N,
    r: SCRYPT.r,
    p: SCRYPT.p,
    maxmem: 256 * 1024 * 1024,
  });
  return `${SCRYPT_PREFIX}${SCRYPT.N}$${SCRYPT.r}$${SCRYPT.p}$${salt.toString('base64')}$${dk.toString('base64')}`;
}

function verifyWithScrypt(hash: string, password: string): boolean {
  const parts = hash.slice(SCRYPT_PREFIX.length).split('$');
  if (parts.length !== 5) return false;
  const [nRaw, rRaw, pRaw, saltRaw, dkRaw] = parts as [string, string, string, string, string];
  const salt = Buffer.from(saltRaw, 'base64');
  const expected = Buffer.from(dkRaw, 'base64');
  const actual = scryptSync(password, salt, expected.length, {
    N: Number.parseInt(nRaw, 10),
    r: Number.parseInt(rRaw, 10),
    p: Number.parseInt(pRaw, 10),
    maxmem: 256 * 1024 * 1024,
  });
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

/** Gera o hash de armazenamento de uma senha. O texto claro e descartado aqui. */
export async function hashPassword(password: string): Promise<string> {
  if (password.length === 0) throw new Error('Senha vazia nao e permitida.');
  const argon2 = loadArgon2();
  if (argon2) return argon2.hash(password, ARGON2_OPTIONS);
  return hashWithScrypt(password);
}

/** Verifica uma senha contra o hash armazenado, sem revelar detalhes em erro. */
export async function verifyPassword(storedHash: string, password: string): Promise<boolean> {
  try {
    if (storedHash.startsWith(SCRYPT_PREFIX)) return verifyWithScrypt(storedHash, password);
    const argon2 = loadArgon2();
    if (!argon2) return false;
    return await argon2.verify(storedHash, password, ARGON2_OPTIONS);
  } catch {
    // Falha de parsing/verificacao nunca vaza motivo para o chamador.
    return false;
  }
}

/** Gera uma senha temporaria legivel para emissao administrativa (FR-004). */
export function generateTemporaryPassword(): string {
  // Sem caracteres ambiguos (0/O, 1/l/I) para ditado em sala de treinamento.
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789';
  const bytes = randomBytes(16);
  let out = '';
  for (const b of bytes) out += alphabet[b % alphabet.length];
  return out;
}

/** Normaliza um login: minusculas e sem espacos nas extremidades (FR-001). */
export function normalizeLogin(login: string): string {
  return login.trim().toLowerCase();
}
