/**
 * Conexao SQLite e runner de migrations (T017).
 *
 * Guardrails (plan.md / research.md secao 3):
 * - WAL habilitado (leitura concorrente durante escrita);
 * - `PRAGMA foreign_keys = ON`;
 * - `busy_timeout` configurado (SQLite tem um unico escritor por vez);
 * - transacoes curtas e SEM I/O de rede dentro delas — o broadcast de socket
 *   acontece somente depois do commit (ver event-publisher.ts).
 */
import { readdirSync, readFileSync, mkdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openDatabase, type SqlDatabase } from './driver.js';

const HERE = dirname(fileURLToPath(import.meta.url));

/** Diretorio de migrations versionadas (`db/migrations/`). */
export function migrationsDir(): string {
  const fromEnv = process.env.ACME_MIGRATIONS_DIR;
  if (fromEnv) return resolve(fromEnv);
  // apps/api/src/db -> raiz do repo
  return resolve(HERE, '..', '..', '..', '..', 'db', 'migrations');
}

export interface DatabaseHandle {
  readonly db: SqlDatabase;
  /** Executa `fn` dentro de uma transacao IMMEDIATE; faz rollback em erro. */
  transaction<T>(fn: () => T): T;
  close(): void;
}

const BUSY_TIMEOUT_MS = 5000;

export async function openConnection(dbPath: string): Promise<DatabaseHandle> {
  if (dbPath !== ':memory:') {
    mkdirSync(dirname(resolve(dbPath)), { recursive: true });
  }
  const db = await openDatabase(dbPath);

  // WAL nao se aplica a bancos em memoria; os demais pragmas sim.
  if (dbPath !== ':memory:') {
    db.exec('PRAGMA journal_mode = WAL');
  }
  db.exec('PRAGMA foreign_keys = ON');
  db.exec(`PRAGMA busy_timeout = ${BUSY_TIMEOUT_MS}`);
  db.exec('PRAGMA synchronous = FULL');

  let depth = 0;
  return {
    db,
    transaction<T>(fn: () => T): T {
      // Transacoes aninhadas reutilizam a externa (sem savepoints no MVP).
      if (depth > 0) return fn();
      depth += 1;
      db.exec('BEGIN IMMEDIATE');
      try {
        const out = fn();
        db.exec('COMMIT');
        return out;
      } catch (err) {
        try {
          db.exec('ROLLBACK');
        } catch {
          /* rollback best-effort */
        }
        throw err;
      } finally {
        depth -= 1;
      }
    },
    close: () => db.close(),
  };
}

/** Aplica as migrations de `db/migrations` em ordem lexicografica, uma vez cada. */
export function runMigrations(handle: DatabaseHandle, dir = migrationsDir()): string[] {
  const { db } = handle;
  db.exec(`CREATE TABLE IF NOT EXISTS schema_migrations (
    name TEXT PRIMARY KEY,
    applied_at TEXT NOT NULL
  )`);

  const applied = new Set(
    (db.prepare('SELECT name FROM schema_migrations').all() as { name: string }[]).map(
      (r) => r.name,
    ),
  );

  const files = readdirSync(dir)
    .filter((f) => f.endsWith('.sql'))
    .sort();

  const executed: string[] = [];
  for (const file of files) {
    if (applied.has(file)) continue;
    const sql = readFileSync(join(dir, file), 'utf8');
    handle.transaction(() => {
      db.exec(sql);
      db.prepare('INSERT INTO schema_migrations (name, applied_at) VALUES (?, ?)').run(
        file,
        new Date().toISOString(),
      );
    });
    executed.push(file);
  }
  return executed;
}

/** Abre a conexao e garante o schema aplicado. Usado pelo servidor e por testes. */
export async function openAndMigrate(dbPath: string): Promise<DatabaseHandle> {
  const handle = await openConnection(dbPath);
  runMigrations(handle);
  return handle;
}
