/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * Relatorio da simulacao: Markdown legivel + JSON com os mesmos dados.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Finding, Findings, ProbeOutcome } from './findings.js';
import type { ScenarioSummary } from './scenarios.js';

const SEVERITY_ORDER = ['critica', 'alta', 'media', 'baixa', 'info'] as const;
const SEVERITY_LABEL: Record<string, string> = {
  critica: 'Crítica',
  alta: 'Alta',
  media: 'Média',
  baixa: 'Baixa',
  info: 'Info',
};


/** O que cada regra garante, em linguagem de gente. */
const RULE_DESCRIPTIONS: Record<string, string> = {
  INV_SEQ_GAPLESS: 'a sequência pública de eventos de cada rodada não tem buracos nem repetições',
  INV_SEQ_LAST_MATCHES: 'last_sequence da rodada é igual ao último evento gravado',
  INV_EVENT_TIME_NONDECREASING: 'os eventos de uma rodada nunca voltam no tempo de jogo',
  INV_NO_EVENT_AFTER_RUN_ENDED: 'nenhum evento é publicado depois de RUN_ENDED',
  INV_RUN_ENDED_ONCE: 'RUN_ENDED é publicado uma única vez',
  INV_RUN_ENDED_EVENT_MATCHES: 'o status da rodada é o mesmo do evento RUN_ENDED',
  INV_SCORE_SUM: 'placar da equipe = soma de score_events',
  INV_SCORE_NONDECREASING: 'o placar nunca diminui',
  INV_SCORE_CONTAINMENT_ONCE: 'contenção pontua no máximo uma vez por ativo',
  INV_SCORE_PROTECTION_WIN_ONCE: 'o marco de proteção (+500) ocorre uma vez',
  INV_SCORE_DIAGNOSIS_CORRECT_ONCE: 'o diagnóstico correto (+500) pontua uma vez',
  INV_SCORE_EVENT_RUNNING_TOTAL: 'SCORE_CHANGED.newScore acompanha o total acumulado',
  INV_ISOLATE_POINTS: 'isolamento vale 10 (firewall) ou 5 (NIC) na primeira vez e 0 depois',
  INV_ISOLATE_BEFORE_DEADLINE: 'isolamento só é aceito antes do prazo',
  INV_ASSET_DEADLINE_ONLY_IN_ALERT: 'só o ativo em ALERT tem prazo',
  INV_ASSET_REVISION_MONOTONIC: 'a revisão do ativo nunca diminui',
  INV_ASSET_STATE_PERSISTED: 'o estado que o motor usa é o que está no banco (revisão/condição)',
  INV_SCHEDULED_STATUS_PERSISTED: 'eventos agendados resolvidos são gravados como tal',
  INV_NOTHING_OVERDUE_AFTER_TICK: 'após cada tick não sobra trabalho vencido que gere eventos',
  INV_ALERT_HAS_ENCRYPT_DEADLINE: 'todo ALERT tem um ENCRYPT_DEADLINE pendente no prazo certo',
  INV_ALERT_DEADLINE_WINDOW: 'prazo do alerta = início + janela (10 s; ERP 10 s)',
  INV_ALERT_TARGETABLE: 'paciente zero e consoles de TI nunca recebem alerta',
  INV_UNTARGETABLE_UNTOUCHED: 'paciente zero e consoles de TI nunca são atacados nem isolados',
  INV_ENCRYPT_EXACTLY_AT_DEADLINE: 'a criptografia acontece exatamente no instante do prazo',
  INV_PHASE_ALERT_FROM_NORMAL: 'sequência de estados: alerta só começa em ativo normal',
  INV_PHASE_ISOLATE_FROM_ALERT: 'sequência de estados: isolamento só a partir de ALERT',
  INV_PHASE_ENCRYPT_FROM_ALERT: 'sequência de estados: criptografia só a partir de ALERT',
  INV_PHASE_REMOVE_FROM_CONTAINED: 'sequência de estados: remoção só de ativo contido',
  INV_REMOVED_METHOD_MATCHES: 'a proteção removida é a que foi aplicada (firewall/NIC)',
  INV_CONTAINMENT_TTL_IN_RANGE: 'a duração da contenção fica dentro do intervalo configurado',
  INV_CONTAINED_IS_NORMAL: 'ativo contido está NORMAL',
  INV_CONTAINED_HAS_EXPIRY_OR_MARKER: 'ativo contido tem expiração pendente ou o marcador (nunca fica preso)',
  INV_FIREWALL_RULE_MATCHES_ISOLATION: 'existe regra de firewall exatamente nos ativos ISOLATED_FW',
  INV_MARKED_HOST_NEVER_ATTACKED: 'host com o marcador nunca é atacado depois de recebê-lo',
  INV_MARKED_HOST_KEEPS_CONFIG: 'host com o marcador nunca perde a configuração de isolamento',
  INV_ERP_ALERT_ONLY_AFTER_ALL_PCS_LOST: 'o ERP só é alertado com os 9 PCs vulneráveis criptografados',
  INV_FILE_LIMIT: 'no máximo 50 arquivos por ativo',
  INV_ENDED_NO_PENDING: 'rodada encerrada não deixa eventos agendados pendentes',
  INV_ENDED_HAS_TIMESTAMP: 'rodada encerrada tem instante de término válido',
  INV_TERMINAL_LOST_ERP_REASON: 'LOST_ERP só com o ERP criptografado',
  INV_TERMINAL_TIMEOUT_AT_DURATION: 'TIMEOUT só na duração configurada',
  INV_TERMINAL_WIN_REQUIREMENTS: 'vitória exige marcador em todos os sobreviventes, marcador da equipe e diagnóstico',
  INV_TERMINAL_WIN_HAS_SCORES: 'vitória registra os 500 + 500 pontos',
  INV_DIAGNOSIS_MAX_ATTEMPTS: 'no máximo 3 tentativas de diagnóstico',
  INV_DIAGNOSIS_COOLDOWN: '≥ 60 s de jogo entre tentativas',
  INV_TIME_MONOTONIC: 'o tempo de jogo nunca anda para trás',
  INV_TIME_FROZEN_WHEN_PAUSED: 'o tempo de jogo fica parado durante a pausa',
  INV_SCHEDULER_NO_EXCEPTION: 'o scheduler nunca engole exceção em advanceRun',
  INV_LEAK_HTTP: 'nenhuma resposta HTTP a jogador contém campo proibido',
  INV_LEAK_WS: 'nenhum quadro WebSocket a jogador contém campo proibido',
  INV_LEAK_SEED: 'a seed privada nunca aparece para jogadores',
  INV_WS_TEAM_ISOLATION: 'jogador nunca recebe quadro de outra equipe',
  INV_WS_PARITY_COMPLETE: 'o que o WebSocket entregou = o que está gravado',
  INV_WS_PAYLOAD_EQUALS_DB: 'payload entregue pelo WebSocket = payload gravado',
  GATE_RESULTS: 'o portão de resultados só abre quando todas as rodadas terminam',
  GATE_DEBRIEFING_OWN_TRUTH_ONLY: 'o debriefing de uma equipe não contém o gabarito da outra',
  ORACLE_COMMAND_RESULT: 'o resultado de cada comando bate com o calculado independentemente do banco',
  CHAOS_IDEMPOTENT_SAME_RECEIPT: 'reenviar o mesmo comando devolve o mesmo recibo',
  CHAOS_IDEMPOTENT_NO_NEW_EFFECT: 'reenviar o mesmo comando não gera novo evento nem ponto',
  CHAOS_IDEMPOTENT_CONFLICT_409: 'mesmo commandId com conteúdo diferente → 409',
  CHAOS_STALE_REVISION_NO_EFFECT: 'revisão desatualizada é recusada sem alterar nada',
  CHAOS_BURST_ONLY_ONE_WINS: 'dois jogadores no mesmo alerta e mesmo instante: só um vence',
  CHAOS_BURST_SCORED_ONCE: '… e a pontuação sai uma única vez',
  CHAOS_FOREIGN_ASSET_REJECTED: 'comando em ativo de outra equipe é recusado',
  CHAOS_FOREIGN_ASSET_UNTOUCHED: '… e o ativo da outra equipe não muda',
  CHAOS_FOREIGN_RUN_READ_404: 'ler a run de outra equipe → 404',
  CHAOS_FOREIGN_RUN_WRITE_404: 'escrever na run de outra equipe → 404',
  CHAOS_PLAYER_FORBIDDEN_ADMIN: 'jogador não alcança rotas de admin/facilitador',
  CHAOS_CSRF_REQUIRED: 'mutação sem token CSRF → 403',
  CHAOS_CSRF_WRONG_TOKEN: 'mutação com CSRF errado → 403',
  CHAOS_NO_SESSION_REJECTED: 'sem sessão → recusado',
  CHAOS_REJECTED_AUTH_NO_EFFECT: 'requisição sem CSRF/sessão não produz efeito',
  CHAOS_INVALID_NAME_REJECTED: 'nomes de arquivo inválidos nunca são criados',
  CHAOS_EMPTY_NAME_400: 'nome vazio → 400',
  CHAOS_FILE_LIMIT_ENFORCED: 'o 51º arquivo é recusado',
  CHAOS_HUGE_JUSTIFICATION_400: 'justificativa > 1000 caracteres → 400',
  CHAOS_EVIDENCE_LIMIT_400: 'mais de 50 evidências → 400',
  CHAOS_DRAFT_TOO_LARGE: 'rascunho > 8 KB → 400',
  CHAOS_ENCRYPTED_FILES_BLOCKED: 'host criptografado não lista arquivos',
  CHAOS_PAUSED_COMMAND_409: 'comando com a partida pausada → 409',
  CHAOS_PAUSED_SNAPSHOT_READABLE: 'o snapshot continua legível (com matchStatus=PAUSED)',
  CHAOS_WS_BAD_JSON_ERROR: 'quadro WS inválido recebe INVALID_MESSAGE',
  CHAOS_WS_FOREIGN_SUBSCRIBE_DENIED: 'assinar a run de outra equipe pelo WS é negado',
  CHAOS_MALFORMED_BODY_4XX: 'corpo malformado/vazio → 4xx',
  PAUSE_FREEZES_GAME_TIME: 'a pausa congela o tempo de jogo',
  PAUSE_PRESERVES_DEADLINE: 'a pausa preserva prazo e estado do alerta em curso',
  LIFECYCLE_PAUSE_OK: 'pausar devolve o tempo de jogo correto',
  LIFECYCLE_DOUBLE_PAUSE_409: 'pausar uma partida já pausada → 409',
  LIFECYCLE_RESUME_OK: 'retomar funciona',
  RESTART_MATCH_PAUSED: 'após reiniciar o servidor a partida volta PAUSED',
  RESTART_GAME_TIME_PRESERVED: 'o tempo de jogo é preservado no reinício',
  RESTART_PENDING_PRESERVED: 'a fila de eventos pendentes é preservada no reinício',
  RESTART_SCORES_PRESERVED: 'os placares são preservados no reinício',
  RESTART_ASSETS_PRESERVED: 'o estado dos ativos é preservado no reinício',
  RESTART_SESSION_SURVIVES: 'as sessões dos jogadores sobrevivem ao reinício',
  RESTART_RESUME_OK: 'o facilitador retoma a partida depois do reinício',
  RESTART_DOWNTIME_NOT_COUNTED: 'a indisponibilidade não é descontada do tempo de jogo',
  WS_STALE_CURSOR_RESNAPSHOT: 'cursor muito antigo → resnapshot-required',
  SIEM_LOGS_OK: 'o endpoint de logs responde 200 aos jogadores',
};

/** Agrupamento por tema para o resumo "o que se manteve íntegro". */
const THEMES: [string, RegExp][] = [
  ['Pontuação', /^INV_SCORE_|^INV_ISOLATE_POINTS/],
  ['Estado dos ativos, alertas e prazos', /^INV_(ASSET|ALERT|PHASE|ENCRYPT|UNTARGETABLE|FILE_LIMIT|ERP)/],
  ['Ciclo de contenção, expiração e reataque', /^INV_(CONTAIN|REMOVED|MARKED|FIREWALL|ISOLATE_BEFORE)/],
  ['Fim de rodada e vitória', /^INV_(TERMINAL|ENDED|RUN_ENDED|NO_EVENT)/],
  ['Eventos em tempo real (sequência, WebSocket)', /^INV_(SEQ|EVENT|WS_PARITY|WS_PAYLOAD)|^WS_/],
  ['Diagnóstico do SIEM', /^INV_DIAGNOSIS|^SIEM_/],
  ['Tempo de jogo, pausa e reinício do servidor', /^INV_TIME|^PAUSE_|^LIFECYCLE_|^RESTART_/],
  ['Consistência da persistência', /^INV_(SCHEDULED|NOTHING|SCHEDULER)/],
  ['Idempotência e concorrência', /^CHAOS_(IDEMPOTENT|BURST|STALE)|^ORACLE_/],
  ['Isolamento entre equipes e vazamento de gabarito', /^INV_(LEAK|WS_TEAM)|^CHAOS_FOREIGN|^GATE_/],
  ['Autorização, sessão e CSRF', /^CHAOS_(PLAYER|CSRF|NO_SESSION|REJECTED_AUTH)/],
  ['Validação de entrada e limites', /^CHAOS_(INVALID|EMPTY|FILE_LIMIT|HUGE|EVIDENCE|DRAFT|ENCRYPTED|PAUSED|WS_BAD|WS_FOREIGN|MALFORMED)/],
];

interface Grouped {
  id: string;
  finding: Finding;
  scenarios: string[];
  total: number;
}

function group(items: Finding[]): Grouped[] {
  const map = new Map<string, Grouped>();
  for (const f of items) {
    // Mesmo problema em outra equipe/ativo/cenario = mesmo achado (agrupa pelo titulo).
    const g = map.get(f.title);
    if (g) {
      g.scenarios.push(f.scenario);
      g.total += f.count;
    } else {
      map.set(f.title, { id: f.id, finding: f, scenarios: [f.scenario], total: f.count });
    }
  }
  return [...map.values()].sort(
    (a, b) =>
      SEVERITY_ORDER.indexOf(a.finding.severity) - SEVERITY_ORDER.indexOf(b.finding.severity) ||
      a.id.localeCompare(b.id),
  );
}

function ms(value: number | null | undefined): string {
  if (value === null || value === undefined) return '-';
  const total = Math.round(value / 1000);
  return `${Math.floor(total / 60)}m${String(total % 60).padStart(2, '0')}s`;
}

export function buildReport(
  findings: Findings,
  summaries: ScenarioSummary[],
  meta: { startedAt: string; command: string },
): { markdown: string; json: any } {
  const defects = group(findings.byKind('defect'));
  const design = group(findings.byKind('design'));
  const harness = group(findings.byKind('harness'));
  const probes = findings.probeOutcomes;

  const probeById = new Map<string, ProbeOutcome[]>();
  for (const p of probes) {
    const list = probeById.get(p.id) ?? [];
    list.push(p);
    probeById.set(p.id, list);
  }

  const lines: string[] = [];
  const push = (...l: string[]): void => void lines.push(...l);

  push(
    '# Relatório da simulação — 2 times × 4 jogadores',
    '',
    `Gerado em ${meta.startedAt}. Reproduzir: \`${meta.command}\``,
    '',
    'A simulação executa partidas completas com a **API HTTP e o WebSocket reais**, o **scheduler real** e um **relógio falso** (só `Date`), com 8 jogadores-bot em 2 times. Ela não altera o jogo: só observa e relata. Serve também como **teste de regressão** — cada defeito encontrado numa execução anterior virou uma verificação que precisa continuar passando.',
    '',
  );

  // ---- resumo ----------------------------------------------------------
  const totalChecks = findings.checkCounts.reduce((s, [, n]) => s + n, 0);
  push(
    '## Resumo',
    '',
    `- **${defects.length}** defeitos distintos (${defects.filter((d) => d.finding.severity === 'critica').length} críticos, ${defects.filter((d) => d.finding.severity === 'alta').length} altos), **${design.length}** observações de design, **${harness.length}** falhas do próprio harness.`,
    `- **${totalChecks.toLocaleString('pt-BR')}** verificações avaliadas (${findings.checkCounts.length} regras distintas) em **${summaries.length}** partidas completas (2 times × 4 jogadores) mais os cenários dirigidos de segurança e persistência.`,
    `- Sondas dirigidas: ${[...probeById.entries()].filter(([, v]) => v.some((p) => p.status === 'confirmed')).length} confirmadas, ${[...probeById.entries()].filter(([, v]) => v.every((p) => p.status === 'not-reproduced')).length} não reproduzidas, ${[...probeById.entries()].filter(([, v]) => v.every((p) => p.status !== 'confirmed') && v.some((p) => p.status === 'accepted')).length} mantidas por decisão.`,
    '',
  );

  // ---- o que se manteve integro ---------------------------------------
  const violationsByCodeEarly = new Map<string, number>();
  for (const f of findings.byKind('defect')) {
    const code = /^\[([A-Z0-9_]+)(?::[^\]]*)?\]/.exec(f.title)?.[1] ?? f.id.split(':')[0]!;
    violationsByCodeEarly.set(code, (violationsByCodeEarly.get(code) ?? 0) + f.count);
  }
  push('## O que se manteve íntegro', '', 'Verificações avaliadas por tema e o número de violações encontradas:', '', '| Tema | Avaliações | Violações |', '|---|---|---|');
  for (const [theme, re] of THEMES) {
    const codes = findings.checkCounts.filter(([code]) => re.test(code));
    if (codes.length === 0) continue;
    const evals = codes.reduce((n, [, c]) => n + c, 0);
    const viol = codes.reduce((n, [code]) => n + (violationsByCodeEarly.get(code) ?? 0), 0);
    push(`| ${theme} | ${evals.toLocaleString('pt-BR')} | ${viol === 0 ? '0 ✅' : viol} |`);
  }
  push('');

  // ---- execucoes -------------------------------------------------------
  push('## Execuções', '', '| Cenário | Seeds (A / B) | Fim (jogo) | Equipe A | Equipe B | Alertas simultâneos máx. (A/B) | Partida ao final |', '|---|---|---|---|---|---|---|');
  for (const s of summaries) {
    const t = (k: 'A' | 'B'): string =>
      `${s.teams[k].status} · ${s.teams[k].score} pts · fim ${ms(s.teams[k].endedAtGameMs)} · perdidos ${s.teams[k].lostAssets} · ${s.teams[k].domainEvents} eventos`;
    push(
      `| ${s.name} | \`${s.seeds.A}\` / \`${s.seeds.B}\` | ${ms(s.gameEndMs)} | ${t('A')} | ${t('B')} | ${s.maxConcurrentAlerts.A} / ${s.maxConcurrentAlerts.B} | ${s.matchStatusAtEnd} |`,
    );
  }
  push('');

  // ---- achados ---------------------------------------------------------
  const renderGroup = (title: string, groups: Grouped[], emptyText: string): void => {
    push(`## ${title}`, '');
    if (groups.length === 0) {
      push(emptyText, '');
      return;
    }
    for (const g of groups) {
      const f = g.finding;
      push(
        `### ${SEVERITY_LABEL[f.severity]} — ${f.title}`,
        '',
        `- **Ocorrências:** ${g.total} em ${new Set(g.scenarios).size} execução(ões): ${[...new Set(g.scenarios)].join(', ')}`,
        `- **Instante (jogo):** ${ms(f.atGameMs)}  ·  **Seeds:** \`${f.seed}\``,
        `- **Detalhe:** ${f.detail.replace(/\n/g, ' ').slice(0, 900)}`,
        '',
      );
    }
  };
  renderGroup('Defeitos confirmados', defects, '_Nenhum defeito encontrado pelas regras avaliadas._');
  renderGroup('Observações de design (funciona como codificado, mas merece decisão)', design, '_Nenhuma._');

  // ---- sondas ----------------------------------------------------------
  push('## Sondas dirigidas (suspeitas levantadas antes da simulação)', '', '| Sonda | Resultado | Descrição |', '|---|---|---|');
  for (const [id, list] of [...probeById.entries()].sort(([a], [b]) => a.localeCompare(b))) {
    const confirmed = list.find((p) => p.status === 'confirmed');
    const accepted = list.find((p) => p.status === 'accepted');
    const shown = confirmed ?? accepted ?? list[0]!;
    push(
      `| ${id} | ${confirmed ? '**CONFIRMADA**' : accepted ? 'mantida por decisão' : 'não reproduzida'} | ${shown.title} |`,
    );
  }
  push('');
  for (const [id, list] of [...probeById.entries()].sort(([a], [b]) => a.localeCompare(b))) {
    const shown = list.find((p) => p.status === 'confirmed') ?? list[0]!;
    push(`- **${id}** (${shown.scenario}): ${shown.detail}`);
  }
  push('');

  // ---- cobertura -------------------------------------------------------
  push('## Cobertura: regras avaliadas', '', '| Regra | O que garante | Avaliações | Violações |', '|---|---|---|---|');
  const violationsByCode = new Map<string, number>();
  for (const f of findings.byKind('defect')) {
    const code = /^\[([A-Z0-9_]+)(?::[^\]]*)?\]/.exec(f.title)?.[1] ?? f.id.split(':')[0]!;
    violationsByCode.set(code, (violationsByCode.get(code) ?? 0) + f.count);
  }
  for (const [code, n] of findings.checkCounts) {
    push(`| \`${code}\` | ${RULE_DESCRIPTIONS[code] ?? RULE_DESCRIPTIONS[code.split(':')[0]!] ?? ''} | ${n.toLocaleString('pt-BR')} | ${violationsByCode.get(code) ?? 0} |`);
  }
  push('');

  // ---- estatisticas ----------------------------------------------------
  push('## Estatísticas', '');
  for (const [groupName, bucket] of Object.entries(findings.stats)) {
    push(`**${groupName}**`, '', '| Item | Valor |', '|---|---|');
    for (const [k, v] of Object.entries(bucket).sort(([a], [b]) => a.localeCompare(b))) push(`| ${k} | ${v} |`);
    push('');
  }

  // ---- limites ---------------------------------------------------------
  push(
    '## Limites desta simulação',
    '',
    '- Cobre a **lógica do jogo e a API** (HTTP + WebSocket + banco). **Não** cobre a interface React: o aviso de proteção removida e o formulário do SIEM foram verificados à parte, em navegador real.',
    '- O relógio é **falso** (só `Date`): prazos e fronteiras são exatos, mas **latência real, jitter de rede e carga** não são medidos (há o teste de carga em `scripts/load-test.mjs`).',
    '- Os jogadores são **bots com atrasos humanos sorteados por seed**; pessoas reais clicam em ordens e tempos que os bots não imitam. Com as mesmas seeds a execução é **idêntica** (ids determinísticos só nos testes).',
    '- Um servidor, um processo: não há teste de múltiplas instâncias (o produto exige instância única).',
    '- As sondas K confirmam ou descartam suspeitas **levantadas antes** da simulação; regras que ninguém imaginou só aparecem se algum invariante genérico as cobrir.',
    '',
  );

  // ---- harness ---------------------------------------------------------
  if (harness.length > 0) {
    push('## Falhas do próprio harness (a corrigir antes de confiar nos números)', '');
    for (const g of harness) push(`- **${g.id}** — ${g.finding.title}: ${g.finding.detail.split('\n')[0]!.slice(0, 300)}`);
    push('');
  }

  const json = {
    geradoEm: meta.startedAt,
    comando: meta.command,
    execucoes: summaries,
    defeitos: defects.map((g) => ({ id: g.id, ...g.finding, ocorrencias: g.total, cenarios: [...new Set(g.scenarios)] })),
    design: design.map((g) => ({ id: g.id, ...g.finding, ocorrencias: g.total, cenarios: [...new Set(g.scenarios)] })),
    harness: harness.map((g) => ({ id: g.id, ...g.finding })),
    sondas: probes,
    regras: findings.checkCounts.map(([codigo, avaliacoes]) => ({ codigo, avaliacoes })),
    estatisticas: findings.stats,
  };
  return { markdown: lines.join('\n') + '\n', json };
}

export function writeReport(
  findings: Findings,
  summaries: ScenarioSummary[],
  meta: { startedAt: string; command: string },
  baseDir = resolve(fileURLToPath(new URL('.', import.meta.url)), '..', '..', 'docs', 'operations'),
): { md: string; json: string } {
  const { markdown, json } = buildReport(findings, summaries, meta);
  mkdirSync(baseDir, { recursive: true });
  const md = resolve(baseDir, 'simulation-report.md');
  const js = resolve(baseDir, 'simulation-findings.json');
  mkdirSync(dirname(md), { recursive: true });
  writeFileSync(md, markdown, 'utf8');
  writeFileSync(js, JSON.stringify(json, null, 2), 'utf8');
  return { md, json: js };
}
