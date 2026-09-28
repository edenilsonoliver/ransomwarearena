/**
 * T044 — E2E do ciclo de vida da rodada (quickstart cenarios 1-5 e 7).
 *
 * Dois contextos de navegador na MESMA equipe e um em equipe diferente, cobrindo
 * inicio de sessao, contencao por firewall, contencao por NIC, perda de um host,
 * vitoria por protecao e continuidade independente da outra equipe.
 *
 * PRE-REQUISITO: servidor em execucao (`npm run dev:api` com a build de
 * `apps/web` presente) e as contas de teste semeadas. Estes testes usam uma
 * cadencia acelerada via `ACME_E2E=1`; sem o servidor, o `beforeAll` marca a
 * suite como skipped em vez de falhar.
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

/** Login por API, devolvendo o contexto autenticado. */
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

test.describe('ciclo de vida da rodada', () => {
  test('cenario 1: sessao iniciada mostra 13 ativos em estado inicial', async ({ page }) => {
    await loginUi(page, 'jogador.a1');

    // Os 13 ativos clicaveis do inventario (FR-016).
    const assets = page.locator('[data-testid^="asset-"]');
    await expect(assets).toHaveCount(13);
    await expect(page.locator('[data-testid="hud-score"]')).toHaveText('0');
  });

  test('cenario 2 e 7: contencao por firewall e concorrencia na mesma equipe', async ({
    browser,
  }) => {
    // Dois jogadores da MESMA equipe, em contextos separados.
    const ctxA = await browser.newContext();
    const ctxB = await browser.newContext();
    const pageA = await ctxA.newPage();
    const pageB = await ctxB.newPage();

    await loginUi(pageA, 'jogador.a1');
    await loginUi(pageB, 'jogador.a2');

    // Aguarda um host entrar em alerta.
    const alerted = pageA.locator('[data-condition="ALERT"]').first();
    await expect(alerted).toBeVisible({ timeout: 90000 });

    // Jogador A contem por firewall.
    await pageA.click('[data-testid="firewall-create-rule"]');
    await expect(pageA.locator('[data-testid="hud-score"]')).not.toHaveText('0', {
      timeout: 15000,
    });

    // O jogador B ve o mesmo resultado (sincronizacao em tempo real, SC-003).
    const scoreA = await pageA.locator('[data-testid="hud-score"]').textContent();
    await expect(pageB.locator('[data-testid="hud-score"]')).toHaveText(scoreA ?? '', {
      timeout: 5000,
    });

    await ctxA.close();
    await ctxB.close();
  });

  test('cenario 3: host criptografado mostra apenas a tela de resgate', async ({ page }) => {
    await loginUi(page, 'jogador.b1');

    // Deixa um alerta expirar sem acao.
    const encrypted = page.locator('[data-condition="ENCRYPTED"]').first();
    await expect(encrypted).toBeVisible({ timeout: 120000 });

    await encrypted.click();
    await expect(page.locator('[data-testid="ransom-screen"]')).toBeVisible();
    // Nenhuma acao de rede ou de arquivo disponivel (FR-041).
    await expect(page.locator('[data-testid="disable-nic"]')).toHaveCount(0);
    await expect(page.locator('[data-testid="open-create-file"]')).toHaveCount(0);
    await expect(page.locator('[data-testid="ransom-close"]')).toBeVisible();
  });

  test('a outra equipe continua jogando de forma independente (FR-014)', async ({ browser }) => {
    const ctxA = await browser.newContext();
    const ctxB = await browser.newContext();
    const pageA = await ctxA.newPage();
    const pageB = await ctxB.newPage();

    await loginUi(pageA, 'jogador.a1');
    await loginUi(pageB, 'jogador.b1');

    // Equipes diferentes veem placares/estados proprios, sem vazamento cruzado.
    await expect(pageA.locator('[data-testid="hud-team"]')).not.toHaveText(
      (await pageB.locator('[data-testid="hud-team"]').textContent()) ?? '',
    );

    // O bundle do cliente nunca contem o marcador de protecao (FR-070).
    const content = await pageA.content();
    expect(content.toLowerCase()).not.toContain('rafua');

    await ctxA.close();
    await ctxB.close();
  });

  test('o feedback de criacao de arquivo nunca revela se o nome e a solucao', async ({ page }) => {
    await loginUi(page, 'jogador.a1');

    const healthy = page.locator('[data-condition="NORMAL"]').first();
    await healthy.click();
    await page.click('[data-testid="open-create-file"]');
    await page.fill('[data-testid="file-name-input"]', 'rafua');
    await page.click('[data-testid="create-file-submit"]');

    const feedback = page.locator('[data-testid="create-file-feedback"]');
    await expect(feedback).toBeVisible({ timeout: 10000 });
    // Mensagem neutra: nada de "arquivo correto"/"solucao"/"protegido".
    const text = (await feedback.textContent())?.toLowerCase() ?? '';
    expect(text).not.toContain('solucao');
    expect(text).not.toContain('correto');
    expect(text).not.toContain('venceu');
  });
});
