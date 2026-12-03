import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openAndMigrate, type DatabaseHandle } from '../../../apps/api/src/db/connection.js';
import { acquireInstanceLock, InstanceLockError } from '../../../apps/api/src/db/instance-lock.js';

describe('migrations e conexao SQLite (T017/T018)', () => {
  let dir: string;
  let handle: DatabaseHandle;

  beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), 'acme-db-'));
    handle = await openAndMigrate(join(dir, 'arena.sqlite'));
  });

  afterEach(() => {
    handle.close();
    rmSync(dir, { recursive: true, force: true });
  });

  const tableNames = (h: DatabaseHandle): string[] =>
    (
      h.db.prepare("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name").all() as {
        name: string;
      }[]
    ).map((r) => r.name);

  it('cria as 17 tabelas de data-model.md', () => {
    const names = tableNames(handle);
    for (const expected of [
      'users',
      'auth_sessions',
      'teams',
      'team_memberships',
      'matches',
      'match_facilitators',
      'match_teams',
      'match_participants',
      'run_scenarios',
      'assets',
      'virtual_files',
      'firewall_rules',
      'scheduled_events',
      'simulated_logs',
      'investigation_drafts',
      'investigation_attempts',
      'score_events',
      'command_receipts',
      'domain_events',
      'audit_events',
    ]) {
      expect(names, `tabela ${expected} ausente`).toContain(expected);
    }
  });

  it('habilita WAL e foreign keys', () => {
    const journal = handle.db.prepare('PRAGMA journal_mode').get() as { journal_mode: string };
    expect(journal.journal_mode.toLowerCase()).toBe('wal');
    const fk = handle.db.prepare('PRAGMA foreign_keys').get() as { foreign_keys: number };
    expect(fk.foreign_keys).toBe(1);
  });

  it('e idempotente ao reaplicar migrations', async () => {
    const before = tableNames(handle).length;
    const again = await openAndMigrate(join(dir, 'arena.sqlite'));
    expect(tableNames(again).length).toBe(before);
    again.close();
  });

  it('faz rollback de transacao com erro', () => {
    expect(() =>
      handle.transaction(() => {
        handle.db
          .prepare(
            'INSERT INTO teams (id, name, color, active, created_at, updated_at) VALUES (?,?,?,1,?,?)',
          )
          .run('t1', 'Equipe A', '#fff', 'now', 'now');
        throw new Error('falha proposital');
      }),
    ).toThrow('falha proposital');
    const rows = handle.db.prepare('SELECT COUNT(*) AS c FROM teams').get() as { c: number };
    expect(rows.c).toBe(0);
  });

  it('rejeita uma segunda instancia proprietaria do mesmo banco', () => {
    const dbPath = join(dir, 'locked.sqlite');
    const lock = acquireInstanceLock(dbPath);
    try {
      expect(() => acquireInstanceLock(dbPath)).toThrow(InstanceLockError);
    } finally {
      lock.release();
    }
    // Apos liberar, uma nova instancia consegue adquirir.
    const second = acquireInstanceLock(dbPath);
    second.release();
  });

  it('assume lock orfao com o proprio pid (container reiniciado como pid 1)', () => {
    const dbPath = join(dir, 'stale.sqlite');
    // Simula o lock deixado no volume por uma execucao anterior que morreu sem
    // liberar e que tinha o mesmo pid que o processo atual.
    writeFileSync(`${dbPath}.lock`, String(process.pid), 'utf8');
    const lock = acquireInstanceLock(dbPath);
    lock.release();
  });
});
