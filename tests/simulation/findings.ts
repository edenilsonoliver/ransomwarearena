/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * Coletor de achados e estatisticas da simulacao.
 *
 * A simulacao NAO falha no primeiro problema: ela acumula achados (com a seed e
 * o instante de jogo para reproduzir) e o relatorio os classifica no final.
 */

export type FindingKind =
  /** Comportamento incorreto confirmado (contradiz regra/documentacao/invariante). */
  | 'defect'
  /** Funciona como codificado, mas e um risco ou contradiz a intencao do jogo. */
  | 'design'
  /** Problema da propria simulacao (oraculo/bot), a corrigir antes de confiar. */
  | 'harness';

export type Severity = 'critica' | 'alta' | 'media' | 'baixa' | 'info';

export interface Finding {
  /** Chave de deduplicacao: mesmo id + cenario = mesma ocorrencia (so incrementa `count`). */
  id: string;
  kind: FindingKind;
  severity: Severity;
  title: string;
  detail: string;
  scenario: string;
  seed: string;
  atGameMs: number | null;
  count: number;
  evidence?: any;
}

export interface ProbeOutcome {
  id: string;
  title: string;
  /**
   * `confirmed`: o comportamento suspeito ocorreu. `not-reproduced`: nao ocorreu.
   * `accepted`: ocorre, mas foi mantido por decisao do produto (nao e achado).
   */
  status: 'confirmed' | 'not-reproduced' | 'accepted';
  scenario: string;
  detail: string;
}

export class Findings {
  private readonly items = new Map<string, Finding>();
  private readonly checks = new Map<string, number>();
  private readonly probes: ProbeOutcome[] = [];
  readonly stats: Record<string, Record<string, number>> = {};

  /** Registra que uma verificacao foi avaliada (denominador do relatorio). */
  checked(code: string, times = 1): void {
    this.checks.set(code, (this.checks.get(code) ?? 0) + times);
  }

  violation(f: Omit<Finding, 'count'>): void {
    const key = `${f.scenario}|${f.id}`;
    const existing = this.items.get(key);
    if (existing) {
      existing.count += 1;
      return;
    }
    this.items.set(key, { ...f, count: 1 });
  }

  probe(outcome: ProbeOutcome): void {
    this.probes.push(outcome);
  }

  /** Contador de estatistica: `stat('rejeicoes', 'REJECTED_X')`. */
  stat(group: string, key: string, by = 1): void {
    const bucket = (this.stats[group] ??= {});
    bucket[key] = (bucket[key] ?? 0) + by;
  }

  /** Mantem o maximo de uma metrica. */
  statMax(group: string, key: string, value: number): void {
    const bucket = (this.stats[group] ??= {});
    bucket[key] = Math.max(bucket[key] ?? 0, value);
  }

  get all(): Finding[] {
    return [...this.items.values()];
  }

  get checkCounts(): [string, number][] {
    return [...this.checks.entries()].sort(([a], [b]) => a.localeCompare(b));
  }

  get probeOutcomes(): ProbeOutcome[] {
    return this.probes;
  }

  byKind(kind: FindingKind): Finding[] {
    return this.all.filter((f) => f.kind === kind);
  }
}
