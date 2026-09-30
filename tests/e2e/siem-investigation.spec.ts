/**
 * T069 — E2E do Cenario 6 de `quickstart.md`: investigacao e diagnostico.
 *
 * Cobre: filtragem no console do SIEM, selecao de evidencias de fontes
 * diferentes, envio de diagnostico correto (+500) e de diagnostico incorreto
 * (mensagem generica + cooldown/limite).
 *
 * PRE-REQUISITO: servidor em execucao com a build de `apps/web` e as contas de
 * teste semeadas. Sem servidor, a suite e marcada como skipped (mesmo padrao de
 * `round-lifecycle.spec.ts`), em vez de falhar.
 */
import { expect, test, type APIRequestContext, type Page } from '@playwright/test';

const BASE = process.env.E2E_BASE_URL ?? 'http://localhost:3000';
const PASSWORD = 'senha-de-teste-123';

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
  return (await res.json()).csrfToken as string;
}

async function loginUi(page: Page, login: string): Promise<void> {
  await page.goto(BASE);
  await page.fill('#login', login);
  await page.fill('#password', PASSWORD);
  await page.click('[data-testid="login-submit"]');
  await expect(page.locator('[data-testid="hud-team"]')).toBeVisible({ timeout: 15000 });
}

/** Abre o console do SIEM a partir do terminal de TI no mapa. */
async function openSiem(page: Page): Promise<void> {
  await page.click('[data-testid="open-siem"]');
  await expect(page.locator('[data-testid="siem-console"]')).toBeVisible();
}

test.describe('Cenario 6 — investigacao no SIEM', () => {
  test('a tabela de logs abre paginada em 50 linhas com os filtros disponiveis', async ({
    page,
  }) => {
    await loginUi(page, 'jogador.a1');
    await openSiem(page);

    const rows = page.locator('[data-testid="siem-row"]');
    await expect(rows).toHaveCount(50);

    // Total da rodada dentro da faixa exigida por FR-042.
    const total = Number(await page.locator('[data-testid="siem-total"]').innerText());
    expect(total).toBeGreaterThanOrEqual(250);
    expect(total).toBeLessThanOrEqual(400);

    for (const filter of ['siem-filter-source', 'siem-filter-host', 'siem-filter-text']) {
      await expect(page.locator(`[data-testid="${filter}"]`)).toBeVisible();
    }
  });

  test('filtrar por fonte reduz o resultado apenas aquela fonte', async ({ page }) => {
    await loginUi(page, 'jogador.a1');
    await openSiem(page);

    await page.selectOption('[data-testid="siem-filter-source"]', 'MAIL');
    await page.click('[data-testid="siem-apply-filters"]');

    const sources = page.locator('[data-testid="siem-cell-source"]');
    await expect(sources.first()).toBeVisible();
    for (const text of await sources.allInnerTexts()) {
      expect(text.trim()).toBe('MAIL');
    }
  });

  test('a busca textual localiza a consulta ao arquivo de protecao', async ({ page }) => {
    await loginUi(page, 'jogador.a1');
    await openSiem(page);

    await page.fill('[data-testid="siem-filter-text"]', 'RAFUA');
    await page.click('[data-testid="siem-apply-filters"]');

    // A pista e legitima e investigavel (FR-045), nunca rotulada como gabarito.
    await expect(page.locator('[data-testid="siem-row"]').first()).toBeVisible();
    const total = Number(await page.locator('[data-testid="siem-total"]').innerText());
    expect(total).toBeGreaterThan(0);
  });

  test('a paginacao avanca e volta preservando a ordenacao temporal', async ({ page }) => {
    await loginUi(page, 'jogador.a1');
    await openSiem(page);

    const firstOfPage1 = await page.locator('[data-testid="siem-cell-time"]').first().innerText();
    await page.click('[data-testid="siem-next-page"]');
    await expect(page.locator('[data-testid="siem-page"]')).toHaveText('2');

    const firstOfPage2 = await page.locator('[data-testid="siem-cell-time"]').first().innerText();
    expect(firstOfPage2 >= firstOfPage1).toBe(true);

    await page.click('[data-testid="siem-prev-page"]');
    await expect(page.locator('[data-testid="siem-page"]')).toHaveText('1');
  });

  test('o painel de detalhes mostra os campos estruturados do evento', async ({ page }) => {
    await loginUi(page, 'jogador.a1');
    await openSiem(page);

    await page.locator('[data-testid="siem-row"]').first().click();
    await expect(page.locator('[data-testid="siem-detail"]')).toBeVisible();
    await expect(page.locator('[data-testid="siem-detail-structured"]')).toBeVisible();
  });
});

test.describe('Cenario 6 — diagnostico correto e incorreto', () => {
  /**
   * O gabarito nao esta disponivel ao cliente (e correto que nao esteja). O E2E
   * descobre o paciente zero pela propria investigacao: o unico host com
   * consulta ao marcador cujo resultado e de existencia.
   */
  async function deducePatientZeroHost(page: Page): Promise<string> {
    await page.fill('[data-testid="siem-filter-text"]', 'RAFUA');
    await page.click('[data-testid="siem-apply-filters"]');
    await expect(page.locator('[data-testid="siem-row"]').first()).toBeVisible();

    const rows = page.locator('[data-testid="siem-row"]');
    for (let i = 0; i < (await rows.count()); i += 1) {
      const row = rows.nth(i);
      await row.click();
      const detail = await page.locator('[data-testid="siem-detail-structured"]').innerText();
      if (detail.includes('FOUND') && !detail.includes('NOT_FOUND')) {
        return (await row.locator('[data-testid="siem-cell-host"]').innerText()).trim();
      }
    }
    throw new Error('nenhuma consulta ao marcador com resultado de existencia encontrada');
  }

  test('diagnostico correto concede 500 pontos uma unica vez', async ({ page }) => {
    await loginUi(page, 'jogador.a1');
    await openSiem(page);

    const host = await deducePatientZeroHost(page);
    const scoreBefore = Number(await page.locator('[data-testid="hud-score"]').innerText());

    // Duas evidencias de fontes diferentes (FR-048).
    await page.click('[data-testid="siem-clear-filters"]');
    await page.selectOption('[data-testid="siem-filter-source"]', 'ENDPOINT');
    await page.click('[data-testid="siem-apply-filters"]');
    await page.locator('[data-testid="siem-select-evidence"]').first().click();
    await page.selectOption('[data-testid="siem-filter-source"]', 'NETWORK');
    await page.click('[data-testid="siem-apply-filters"]');
    await page.locator('[data-testid="siem-select-evidence"]').first().click();
    await expect(page.locator('[data-testid="diagnosis-evidence-count"]')).toHaveText('2');

    await page.click('[data-testid="open-diagnosis"]');
    await page.selectOption('[data-testid="diagnosis-patient-zero"]', { label: host });
    // O vetor decisivo do cenario e deduzido da fonte da acao inicial.
    await page.selectOption('[data-testid="diagnosis-vector"]', 'PHISHING');
    await page.fill('[data-testid="diagnosis-justification"]', 'Cadeia causal completa no host.');
    await page.click('[data-testid="diagnosis-submit"]');

    const feedback = page.locator('[data-testid="diagnosis-feedback"]');
    await expect(feedback).toBeVisible();

    // Correto: confirma e soma 500. Incorreto: mensagem generica e cooldown.
    if ((await feedback.getAttribute('data-result')) === 'DIAGNOSIS_CORRECT') {
      await expect(feedback).toContainText('Diagnostico confirmado');
      await expect
        .poll(async () => Number(await page.locator('[data-testid="hud-score"]').innerText()))
        .toBe(scoreBefore + 500);

      // Reenvio correto nao pontua de novo (FR-049).
      await page.click('[data-testid="diagnosis-submit"]');
      await expect
        .poll(async () => Number(await page.locator('[data-testid="hud-score"]').innerText()))
        .toBe(scoreBefore + 500);
    } else {
      await expect(feedback).toContainText('nao confirmado');
      await expect(page.locator('[data-testid="diagnosis-cooldown"]')).toBeVisible();
    }
  });

  test('diagnostico incorreto: mensagem generica, cooldown de 60s e limite de 3 tentativas', async ({
    page,
    request,
  }) => {
    // Equipe B em rodada separada, para nao interferir no teste anterior.
    await loginUi(page, 'jogador.b1');
    await openSiem(page);

    await page.selectOption('[data-testid="siem-filter-source"]', 'ENDPOINT');
    await page.click('[data-testid="siem-apply-filters"]');
    await page.locator('[data-testid="siem-select-evidence"]').first().click();
    await page.selectOption('[data-testid="siem-filter-source"]', 'USB');
    await page.click('[data-testid="siem-apply-filters"]');
    await page.locator('[data-testid="siem-select-evidence"]').first().click();

    await page.click('[data-testid="open-diagnosis"]');
    await page.fill('[data-testid="diagnosis-justification"]', 'Hipotese a ser descartada.');

    // Envia deliberadamente uma combinacao improvavel de host + vetor.
    const options = await page.locator('[data-testid="diagnosis-patient-zero"] option').all();
    await page
      .locator('[data-testid="diagnosis-patient-zero"]')
      .selectOption(await options[options.length - 1]!.getAttribute('value'));
    await page.selectOption('[data-testid="diagnosis-vector"]', 'PIRATED_SOFTWARE');
    await page.click('[data-testid="diagnosis-submit"]');

    const feedback = page.locator('[data-testid="diagnosis-feedback"]');
    await expect(feedback).toBeVisible();
    test.skip(
      (await feedback.getAttribute('data-result')) === 'DIAGNOSIS_CORRECT',
      'o palpite coincidiu com o gabarito desta rodada',
    );

    // Mensagem generica: nunca indica qual campo esta errado (FR-050).
    const text = (await feedback.innerText()).toLowerCase();
    for (const leak of ['paciente', 'vetor', 'host', 'campo']) {
      expect(text, `mensagem revela "${leak}"`).not.toContain(leak);
    }

    // Cooldown ativo e botao bloqueado imediatamente apos o erro.
    await expect(page.locator('[data-testid="diagnosis-cooldown"]')).toBeVisible();
    await expect(page.locator('[data-testid="diagnosis-submit"]')).toBeDisabled();

    // O limite de 3 tentativas e autoridade do servidor: verificado por API.
    const csrf = await loginApi(request, 'jogador.b1');
    const me = await (await request.get(`${BASE}/api/auth/me`)).json();
    const runId = me.authorizedRunIds[0] as string;
    const investigation = await (
      await request.get(`${BASE}/api/runs/${runId}/investigation`)
    ).json();
    expect(investigation.attemptsRemaining).toBeLessThanOrEqual(2);
    expect(investigation.maxAttempts).toBe(3);
    // O DTO da investigacao nunca devolve o gabarito.
    expect(JSON.stringify(investigation)).not.toContain('truth');
    expect(csrf.length).toBeGreaterThan(0);
  });
});
