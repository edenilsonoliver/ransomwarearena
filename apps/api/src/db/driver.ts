/**
 * Adaptador minimo de driver SQLite sincrono.
 *
 * Preferencia: `better-sqlite3` (escolha de research.md secao 3). Quando o
 * binario nativo nao esta disponivel no ambiente (ex.: maquina de dev sem
 * toolchain C++), caimos para o `node:sqlite` embutido do Node, que expoe a
 * mesma semantica sincrona (prepare/run/get/all/exec) e o mesmo engine SQLite.
 * Isso mantem o codigo de aplicacao identico nos dois casos e as migrations
 * executaveis em qualquer ambiente; o Dockerfile instala o nativo.
 */
import { createRequire } from 'node:module';

export interface SqlStatement {
  run(...params: unknown[]): { changes: number | bigint };
  get(...params: unknown[]): unknown;
  all(...params: unknown[]): unknown[];
}

export interface SqlDatabase {
  prepare(sql: string): SqlStatement;
  exec(sql: string): void;
  close(): void;
  readonly driverName: string;
}

type BetterSqliteCtor = new (path: string) => {
  prepare(sql: string): SqlStatement;
  exec(sql: string): void;
  close(): void;
};

async function tryBetterSqlite(path: string): Promise<SqlDatabase | null> {
  try {
    const require = createRequire(import.meta.url);
    const mod = require('better-sqlite3') as BetterSqliteCtor & { default?: BetterSqliteCtor };
    const Ctor = mod.default ?? mod;
    const db = new Ctor(path);
    return {
      prepare: (sql) => db.prepare(sql),
      exec: (sql) => db.exec(sql),
      close: () => db.close(),
      driverName: 'better-sqlite3',
    };
  } catch {
    return null;
  }
}

type DatabaseSyncCtor = new (path: string) => {
  prepare(sql: string): {
    run(...p: never[]): { changes: number | bigint };
    get(...p: never[]): unknown;
    all(...p: never[]): unknown[];
  };
  exec(sql: string): void;
  close(): void;
};

/**
 * `node:sqlite` e carregado via `createRequire` em vez de `import()` porque
 * bundlers (Vite/Vitest) tentam resolver o especificador como um pacote npm
 * chamado "sqlite" e falham. `createRequire` usa o resolvedor nativo do Node.
 */
function loadNodeSqlite(): { DatabaseSync: DatabaseSyncCtor } {
  const require = createRequire(import.meta.url);
  return require('node:sqlite') as { DatabaseSync: DatabaseSyncCtor };
}

async function openNodeSqlite(path: string): Promise<SqlDatabase> {
  const { DatabaseSync } = loadNodeSqlite();
  const db = new DatabaseSync(path);
  return {
    prepare(sql: string): SqlStatement {
      const stmt = db.prepare(sql);
      // node:sqlite nao aceita `undefined` como parametro ligado; normaliza para null.
      const norm = (params: unknown[]): unknown[] =>
        params.map((p) => {
          if (p === undefined) return null;
          if (typeof p === 'boolean') return p ? 1 : 0;
          return p;
        });
      return {
        run: (...params: unknown[]) =>
          stmt.run(...(norm(params) as never[])) as { changes: number | bigint },
        get: (...params: unknown[]) => stmt.get(...(norm(params) as never[])),
        all: (...params: unknown[]) => stmt.all(...(norm(params) as never[])) as unknown[],
      };
    },
    exec: (sql: string) => db.exec(sql),
    close: () => db.close(),
    driverName: 'node:sqlite',
  };
}

export async function openDatabase(path: string): Promise<SqlDatabase> {
  return (await tryBetterSqlite(path)) ?? (await openNodeSqlite(path));
}
