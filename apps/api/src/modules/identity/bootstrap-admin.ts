/**
 * Bootstrap do primeiro administrador.
 *
 * Problema: FR-002 proibe autocadastro publico e todas as rotas `/admin/*`
 * exigem uma sessao ADMIN — em um banco vazio ninguem consegue entrar. Os
 * documentos de design nao definem como nasce a primeira conta, entao aqui vai a
 * opcao mais conservadora compativel com os guardrails:
 *
 * - NAO existe rota HTTP de bootstrap. A criacao acontece na inicializacao do
 *   processo, a partir de variaveis de ambiente, com acesso ao servidor.
 * - Roda SOMENTE quando a tabela `users` esta completamente vazia. A partir da
 *   segunda conta, a criacao e exclusivamente via `POST /admin/users`.
 * - A senha vem de `ACME_BOOTSTRAP_PASSWORD`; se ausente, e sorteada e impressa
 *   UMA vez no log de inicializacao (nunca persistida em claro).
 * - `must_change_password = 1`: a senha de bootstrap serve para o primeiro
 *   acesso e precisa ser trocada via `POST /auth/change-password`.
 */
import { randomUUID } from 'node:crypto';
import type { DatabaseHandle } from '../../db/connection.js';
import { generateTemporaryPassword, hashPassword, normalizeLogin } from './password.js';

export interface BootstrapResult {
  created: boolean;
  login?: string;
  /** Presente apenas quando a senha foi sorteada e precisa ser exibida. */
  generatedPassword?: string;
}

export async function bootstrapFirstAdmin(handle: DatabaseHandle): Promise<BootstrapResult> {
  const count = handle.db.prepare('SELECT COUNT(*) AS c FROM users').get() as { c: number };
  if (Number(count.c) > 0) return { created: false };

  const login = normalizeLogin(process.env.ACME_BOOTSTRAP_LOGIN ?? 'admin');
  const fromEnv = process.env.ACME_BOOTSTRAP_PASSWORD;
  const password = fromEnv && fromEnv.length >= 10 ? fromEnv : generateTemporaryPassword();

  const id = randomUUID();
  const now = new Date().toISOString();
  handle.db
    .prepare(
      `INSERT INTO users (id, display_name, login_normalized, password_hash, role, active,
                          must_change_password, created_at, updated_at)
       VALUES (?, ?, ?, ?, 'ADMIN', 1, 1, ?, ?)`,
    )
    .run(id, 'Administrador', login, await hashPassword(password), now, now);

  return fromEnv ? { created: true, login } : { created: true, login, generatedPassword: password };
}
