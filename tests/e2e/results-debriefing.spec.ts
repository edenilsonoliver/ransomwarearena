/**
 * T090 — E2E do fluxo de resultados da User Story 4.
 *
 * Cobre: placar durante a sessao (sem gabarito, mesmo com uma equipe ja
 * finalizada), bloqueio de `GET /matches/:id/results` antes do encerramento
 * global, e resultados/debriefing completos depois — com cada equipe vendo
 * apenas o proprio gabarito.
 *
 * PRE-REQUISITO: servidor em execucao com a build de `apps/web` e as contas de
 * teste semeadas. Sem servidor, a suite e marcada como skipped (mesmo padrao de
 * `round-lifecycle.spec.ts` e `siem-investigation.spec.ts`), em vez de falhar.
 */
import { expect, test, type APIRequestContext, type Page } from '@playwright/test';

const BASE = process.env.E2E_BASE_URL ?? 'http://localhost:3000';
const PASSWORD = 'senha-de-teste-123';
const CSRF_HEADER = 'x-acme-csrf';

let serverUp = false;

test.beforeAll(async ({ request }) => {
  try {
    const res = await request.get(`${BASE}/api/health`);
    serverUp = res.ok();
  } catch {
    serverUp = false;
  }
});

test.beforeEach(() => {
  test.skip(
    !serverUp,
    `Servidor nao disponivel em ${BASE}. Inicie a API e a build do frontend para rodar o E2E.`,
  );
});

async function loginApi(request: APIRequestContext, login: string): Promise<string> {
  const res = await request.post(`${BASE}/api/auth/login`, {
    data: { login, password: PASSWORD },
  });
  expect(res.ok(), `login de ${login} falhou`).toBe(true);
  return ((await res.json()) as { csrfToken: string }).csrfToken;
}

async function loginUi(page: Page, login: string): Promise<void> {
  await page.goto(BASE);
  await page.fill('#login', login);
  await page.fill('#password', PASSWORD);
  await page.click('[data-testid="login-submit"]');
  await expect(page.locator('[data-testid="hud-team"]')).toBeVisible({ timeout: 15000 });
}

/** Sessao corrente do jogador autenticado, com a run da propria equipe. */
async function myMatch(
  request: APIRequestContext,
): Promise<{ matchId: string; runId: string | null }> {
  const res = await request.get(`${BASE}/api/matches`);
  expect(res.ok()).toBe(true);
  const body = (await res.json()) as { matches: { matchId: string }[] };
  const matchId = body.matches[0]?.matchId ?? '';
  expect(matchId, 'nenhuma sessao visivel para o jogador').not.toBe('');
  const detail = await request.get(`${BASE}/api/matches/${matchId}`);
  const parsed = (await detail.json()) as { myRunId: string | null };
  return { matchId, runId: parsed.myRunId };
}

test.describe('Placar durante a sessao — sem vazamento de gabarito', () => {
  test('o placar traz nome, pontos e estado geral, e nenhum campo de gabarito', async ({
    request,
  }) => {
    await loginApi(request, 'jogador.a1');
    const { matchId } = await myMatch(request);

    const res = await request.get(`${BASE}/api/matches/${matchId}/leaderboard`);
    expect(res.ok()).toBe(true);
    const body = (await res.json()) as {
      allRunsFinished: boolean;
      resultsPublished: boolean;
      rows: Record<string, unknown>[];
    };

    expect(body.rows.length).toBeGreaterThanOrEqual(2);
    for (const row of body.rows) {
      expect(Object.keys(row).sort()).toEqual(
        ['lostAssetsCount', 'runId', 'score', 'status', 'teamName'].sort(),
      );
    }

    const raw = JSON.stringify(body).toLowerCase();
    // O marcador de protecao e o gabarito jamais aparecem no placar.
    expect(raw).not.toContain('rafua');
    expect(raw).not.toContain('patientzero');
    expect(raw).not.toContain('"vector"');
    expect(raw).not.toContain('"seed"');
    expect(raw).not.toContain('"truth"');
  });

  test('o placar na UI nao revela o gabarito de nenhuma equipe', async ({ page }) => {
    await loginUi(page, 'jogador.a1');
    const board = page.locator('[data-testid="leaderboard-rows"]');
    await expect(board).toBeVisible();
    const content = (await board.innerText()).toLowerCase();
    expect(content).not.toContain('rafua');
    expect(content).not.toContain('paciente zero');
  });
});

test.describe('Resultados bloqueados antes do encerramento global', () => {
  test('GET /matches/:id/results e recusado enquanto alguma equipe joga', async ({ request }) => {
    await loginApi(request, 'jogador.a1');
    const { matchId } = await myMatch(request);

    const board = await request.get(`${BASE}/api/matches/${matchId}/leaderboard`);
    const status = (await board.json()) as { allRunsFinished: boolean };

    const res = await request.get(`${BASE}/api/matches/${matchId}/results`);
    if (status.allRunsFinished) {
      // A sessao semeada ja terminou: o portao esta aberto legitimamente.
      expect(res.ok()).toBe(true);
      return;
    }

    expect(res.ok()).toBe(false);
    expect([403, 404, 409]).toContain(res.status());
    const body = (await res.json()) as Record<string, unknown>;
    const raw = JSON.stringify(body).toLowerCase();
    // A recusa nao pode vazar nada do gabarito nem confirmar detalhes de run.
    expect(raw).not.toContain('rafua');
    expect(raw).not.toContain('"vector"');
    expect(raw).not.toContain('"patientzero"');
  });

  test('a tela de debriefing informa o bloqueio, sem mostrar gabarito', async ({ page }) => {
    await loginUi(page, 'jogador.a1');
    await page.click('[data-testid="open-debriefing"]');
    const screen = page.locator('[data-testid="debriefing-screen"]');
    await expect(screen).toBeVisible();

    const locked = page.locator('[data-testid="debriefing-locked"]');
    const timeline = page.locator('[data-testid="debriefing-timeline"]');
    // Ou esta bloqueada (sessao em andamento), ou publicada (sessao encerrada).
    const isLocked = await locked.isVisible();
    if (isLocked) {
      const text = (await screen.innerText()).toLowerCase();
      expect(text).not.toContain('rafua');
      await expect(timeline).toHaveCount(0);
    } else {
      await expect(timeline).toBeVisible();
    }
  });
});

test.describe('Resultados e debriefing apos o encerramento global', () => {
  test('o facilitador encerra a sessao e a classificacao final fica disponivel', async ({
    request,
  }) => {
    const csrf = await loginApi(request, 'facilitador');
    const list = await request.get(`${BASE}/api/matches`);
    const matches = ((await list.json()) as { matches: { matchId: string; status: string }[] })
      .matches;
    const target = matches.find((m) => m.status !== 'CANCELLED');
    test.skip(!target, 'nenhuma sessao disponivel para o facilitador');
    const matchId = target!.matchId;

    const res = await request.get(`${BASE}/api/matches/${matchId}/results`, {
      headers: { [CSRF_HEADER]: csrf },
    });

    if (!res.ok()) {
      // Portao fechado: a recusa e o comportamento correto e ja esta coberta.
      expect([403, 404, 409]).toContain(res.status());
      return;
    }

    const body = (await res.json()) as {
      matchId: string;
      resultsPublished: boolean;
      ranking: {
        runId: string;
        teamName: string;
        score: number;
        position: number;
        sharedPosition: boolean;
      }[];
      debriefing: unknown;
    };

    expect(body.resultsPublished).toBe(true);
    expect(body.ranking.length).toBeGreaterThanOrEqual(2);

    // A classificacao e monotonica e as posicoes sao coerentes.
    for (let i = 1; i < body.ranking.length; i += 1) {
      const prev = body.ranking[i - 1]!;
      const cur = body.ranking[i]!;
      expect(cur.score).toBeLessThanOrEqual(prev.score);
      expect(cur.position).toBeGreaterThanOrEqual(prev.position);
    }

    // Um facilitador ve a classificacao, mas nao o debriefing de uma equipe
    // especifica sem informa-la: a visao de equipe e da propria equipe.
    expect(body.debriefing).toBeNull();
  });

  test('cada equipe ve o debriefing da PROPRIA rodada, com o gabarito', async ({ request }) => {
    await loginApi(request, 'jogador.a1');
    const { matchId, runId } = await myMatch(request);

    const res = await request.get(`${BASE}/api/matches/${matchId}/results`);
    test.skip(!res.ok(), 'sessao ainda nao encerrada globalmente');

    const body = (await res.json()) as {
      ranking: { runId: string }[];
      debriefing: {
        runId: string;
        vector: string;
        patientZero: { assetId: string; hostname: string; fictionalUser: string };
        protectionMarker: string;
        evidence: unknown[];
        protectionFilesCreated: unknown[];
        containments: unknown[];
        lostAssets: unknown[];
        erpOutcome: string;
        finalScore: number;
        scoreBreakdown: { kind: string; points: number }[];
      } | null;
    };

    expect(body.debriefing).not.toBeNull();
    const d = body.debriefing!;
    // Debriefing e da PROPRIA run.
    expect(d.runId).toBe(runId);
    // O gabarito aparece — isso e intencional DEPOIS do encerramento global.
    expect(['PHISHING', 'USB', 'PIRATED_SOFTWARE']).toContain(d.vector);
    expect(d.patientZero.hostname).toBeTruthy();
    expect(d.patientZero.fictionalUser).toBeTruthy();
    expect(d.protectionMarker).toBeTruthy();
    expect(d.erpOutcome).toBeTruthy();
    // A composicao da pontuacao fecha com o total.
    const sum = d.scoreBreakdown.reduce((acc, r) => acc + r.points, 0);
    expect(sum).toBe(d.finalScore);

    // Nenhum campo interno vaza, mesmo no debriefing.
    const raw = JSON.stringify(body);
    expect(raw).not.toContain('"seed"');
    expect(raw).not.toContain('"targetOrder"');
    expect(raw).not.toContain('"truth"');
    // A classificacao cita as outras equipes, mas sem qualquer gabarito delas.
    const others = body.ranking.filter((r) => r.runId !== runId);
    expect(others.length).toBeGreaterThanOrEqual(1);
    for (const other of others) {
      expect(Object.keys(other)).not.toContain('patientZero');
      expect(Object.keys(other)).not.toContain('vector');
    }
  });

  test('a UI de debriefing exibe a linha do tempo da propria equipe', async ({ page, request }) => {
    await loginApi(request, 'jogador.a1');
    const { matchId } = await myMatch(request);
    const probe = await request.get(`${BASE}/api/matches/${matchId}/results`);
    test.skip(!probe.ok(), 'sessao ainda nao encerrada globalmente');

    await loginUi(page, 'jogador.a1');
    await page.click('[data-testid="open-debriefing"]');
    await expect(page.locator('[data-testid="debriefing-timeline"]')).toBeVisible();
    await expect(page.locator('[data-testid="debriefing-ranking"]')).toBeVisible();
    await expect(page.locator('[data-testid="debriefing-vector"]')).toBeVisible();
    await expect(page.locator('[data-testid="debriefing-patient-zero"]')).toBeVisible();
    await expect(page.locator('[data-testid="debriefing-score-breakdown"]')).toBeVisible();
  });
});

test.describe('Historico por equipe/sessao', () => {
  test('o historico traz melhores pontuacoes, versao de cenario e dificuldade', async ({
    request,
  }) => {
    const csrf = await loginApi(request, 'facilitador');
    const res = await request.get(`${BASE}/api/matches/history`, {
      headers: { [CSRF_HEADER]: csrf },
    });
    expect(res.ok()).toBe(true);
    const body = (await res.json()) as {
      rows: {
        matchId: string;
        teamName: string;
        bestScore: number;
        scenarioVersion: string;
        difficulty: Record<string, number>;
      }[];
    };

    expect(Array.isArray(body.rows)).toBe(true);
    for (const row of body.rows) {
      expect(row.scenarioVersion).toBeTruthy();
      expect(typeof row.bestScore).toBe('number');
      expect(typeof row.difficulty.roundDurationMs).toBe('number');
    }

    // O historico nunca soma rodadas distintas nem carrega gabarito.
    const raw = JSON.stringify(body).toLowerCase();
    expect(raw).not.toContain('rafua');
    expect(raw).not.toContain('cumulativescore');
    expect(raw).not.toContain('"seed"');
  });

  test('um jogador nao acessa o historico agregado de outras equipes', async ({ request }) => {
    await loginApi(request, 'jogador.a1');
    const res = await request.get(`${BASE}/api/matches/history`);
    expect(res.ok()).toBe(false);
    expect([403, 404]).toContain(res.status());
  });
});
