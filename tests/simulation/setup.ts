/**
 * Setup global da simulacao: troca `randomUUID` (so ele) por um gerador
 * deterministico, de modo que a MESMA seed reproduza a MESMA partida — ids de
 * ativos, de eventos agendados e de comandos incluidos. Todo o resto de
 * `node:crypto` (tokens de sessao, hashes) segue real.
 *
 * O gerador so e ativado por `installDeterministicIds`; fora disso o mock repassa
 * para o `randomUUID` verdadeiro.
 */
import { vi } from 'vitest';

vi.mock('node:crypto', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:crypto')>();
  const randomUUID = (): string => {
    const hook = (globalThis as { __simUuid?: () => string }).__simUuid;
    return hook ? hook() : actual.randomUUID();
  };
  return { ...actual, randomUUID, default: { ...(actual as unknown as { default?: object }).default, randomUUID } };
});
