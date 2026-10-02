/**
 * Migration 0006 — amplia o CHECK de `scheduled_events.kind` (CONTAINMENT_EXPIRE).
 *
 * O SQLite nao altera um CHECK, entao a tabela e recriada; este teste garante que
 * um banco JA EXISTENTE (migrations 0001-0005 aplicadas, com linhas) atualiza sem
 * perder dados e passa a aceitar o novo tipo.
 */
import { copyFileSync, mkdirSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  migrationsDir,
  openConnection,
  runMigrations,
  type DatabaseHandle,
} from '../../../apps/api/src/db/connection.js';

describe('migration 0006 (expiracao de contencao)', () => {
  let dir: string;
  let handle: DatabaseHandle;

  beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), 'acme-mig6-'));
    handle = await openConnection(join(dir, 'arena.sqlite'));
  });

  afterEach(() => {
    handle.close();
    rmSync(dir, { recursive: true, force: true });
  });

  const insertEvent = (id: string, kind: string): void => {
    handle.db
      .prepare(
        `INSERT INTO scheduled_events (id, run_id, due_game_ms, kind, asset_id, status)
         VALUES (?, 'run-x', 1000, ?, NULL, 'PENDING')`,
      )
      .run(id, kind);
  };

  it('preserva as linhas existentes e passa a aceitar CONTAINMENT_EXPIRE', () => {
    // Banco "antigo": so as migrations anteriores a 0006.
    const legacy = join(dir, 'legacy-migrations');
    mkdirSync(legacy);
    for (const file of readdirSync(migrationsDir()).filter((f) => f < '0006')) {
      copyFileSync(join(migrationsDir(), file), join(legacy, file));
    }
    runMigrations(handle, legacy);

    // Linhas sem pai valido: o FK e desligado so para semear o cenario antigo.
    handle.db.exec('PRAGMA foreign_keys = OFF');
    insertEvent('old-1', 'ALERT_START');
    insertEvent('old-2', 'ROUND_TIMEOUT');
    expect(() => insertEvent('old-3', 'CONTAINMENT_EXPIRE')).toThrow();

    const applied = runMigrations(handle);
    // A 0006 e a primeira pendente; migracoes posteriores tambem podem rodar.
    expect(applied[0]).toBe('0006_containment_expiry.sql');

    const rows = handle.db.prepare('SELECT id, kind FROM scheduled_events ORDER BY id').all();
    expect(rows).toEqual([
      { id: 'old-1', kind: 'ALERT_START' },
      { id: 'old-2', kind: 'ROUND_TIMEOUT' },
    ]);

    expect(() => insertEvent('new-1', 'CONTAINMENT_EXPIRE')).not.toThrow();
    expect(() => insertEvent('bad-1', 'NAO_EXISTE')).toThrow();

    // Os indices de varredura do scheduler foram recriados.
    const indexes = (
      handle.db
        .prepare("SELECT name FROM sqlite_master WHERE type='index' AND tbl_name='scheduled_events'")
        .all() as { name: string }[]
    ).map((i) => i.name);
    expect(indexes).toEqual(
      expect.arrayContaining(['idx_scheduled_events_due', 'idx_scheduled_events_run']),
    );
  });
});
