/**
 * Lock de instancia unica (T018).
 *
 * O scheduler autoritativo precisa rodar em UM unico processo (research.md
 * secao 9: multiplos schedulers concorrentes sao explicitamente proibidos).
 * Este lock falha na inicializacao se outro processo vivo ja for proprietario
 * do arquivo SQLite.
 */
import {
  existsSync,
  readFileSync,
  unlinkSync,
  writeFileSync,
  openSync,
  closeSync,
  mkdirSync,
} from 'node:fs';
import { dirname, resolve } from 'node:path';

export interface InstanceLock {
  readonly lockPath: string;
  release(): void;
}

export class InstanceLockError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'InstanceLockError';
  }
}

function processIsAlive(pid: number): boolean {
  try {
    // Sinal 0 nao envia nada; apenas testa a existencia do processo.
    process.kill(pid, 0);
    return true;
  } catch (err) {
    // EPERM = existe mas pertence a outro usuario; considerar vivo.
    return (err as NodeJS.ErrnoException).code === 'EPERM';
  }
}

/** Locks vivos neste processo, para detectar dupla aquisicao no mesmo PID. */
const heldByThisProcess = new Set<string>();

export function acquireInstanceLock(dbPath: string): InstanceLock {
  const lockPath = `${resolve(dbPath)}.lock`;

  // Um lock ativo do PROPRIO processo tambem e conflito: um unico processo nao
  // pode abrir duas instancias do scheduler autoritativo.
  if (heldByThisProcess.has(lockPath)) {
    throw new InstanceLockError(
      `Este processo ja e proprietario de ${dbPath}. ` +
        'Apenas uma instancia do scheduler autoritativo e permitida.',
    );
  }

  if (existsSync(lockPath)) {
    const raw = readFileSync(lockPath, 'utf8').trim();
    const pid = Number.parseInt(raw, 10);
    // Se o lock aponta para o NOSSO pid mas nao esta em heldByThisProcess, ele e
    // orfao: um processo anterior com o mesmo pid morreu sem liberar. Isso e o
    // caso normal em containers, onde o servico sempre roda como pid 1 e o lock
    // persiste no volume entre execucoes (SIGKILL, OOM, Docker Desktop fechado).
    if (Number.isFinite(pid) && pid !== process.pid && processIsAlive(pid)) {
      throw new InstanceLockError(
        `Outra instancia (pid ${pid}) ja e proprietaria de ${dbPath}. ` +
          'Apenas um processo pode executar o scheduler autoritativo.',
      );
    }
    // Lock orfao de um processo morto: seguro remover.
    unlinkSync(lockPath);
  }

  // Garante que o diretorio do banco existe antes de criar o arquivo de lock.
  mkdirSync(dirname(lockPath), { recursive: true });

  // 'wx' falha se o arquivo aparecer entre a checagem e a criacao (corrida).
  try {
    const fd = openSync(lockPath, 'wx');
    closeSync(fd);
  } catch (err) {
    throw new InstanceLockError(
      `Nao foi possivel criar o lock de instancia em ${lockPath}: ${(err as Error).message}`,
    );
  }
  writeFileSync(lockPath, String(process.pid), 'utf8');
  heldByThisProcess.add(lockPath);

  let released = false;
  const release = (): void => {
    if (released) return;
    released = true;
    heldByThisProcess.delete(lockPath);
    try {
      if (existsSync(lockPath)) {
        const owner = Number.parseInt(readFileSync(lockPath, 'utf8').trim(), 10);
        if (owner === process.pid) unlinkSync(lockPath);
      }
    } catch {
      /* liberacao best-effort */
    }
  };

  process.once('exit', release);
  return { lockPath, release };
}
