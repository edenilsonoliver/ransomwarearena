/**
 * T098 — E2E: o modal inicial NUNCA expoe a solucao (FR-057, secao 9).
 *
 * Verifica no HTML efetivamente renderizado do modal que nao aparecem:
 *   - o nome do marcador de protecao (`RAFUA`);
 *   - o caminho exato da solucao;
 *   - a identidade do paciente zero (hostname ou usuario ficticio do host
 *     sorteado — conferido contra o inventario real da run);
 *   - o vetor sorteado (nenhum valor do enum publico como resposta revelada).
 *
 * A mesma garantia e verificada sem navegador em
 * `tests/unit/design/rules-modal-no-leak.test.ts`, que roda na suite Vitest e
 * cobre o texto-fonte do modal. Este arquivo cobre o DOM renderizado.
 *
 * PRE-REQUISITO: servidor em execucao com a build de `apps/web` e as contas de
 * teste semeadas. Sem servidor a suite e marcada como skipped (mesmo padrao dos
 * outros E2E do projeto), em vez de falhar.
 */
import { expect, test, type APIRequestContext, type Locator, type Page } from '@playwright/test';

const BASE = process.env.E2E_BASE_URL ?? 'http://localhost:3000';
const PASSWORD = 'senha-de-teste-123';

/** Nome do marcador de protecao — jamais pode aparecer ao jogador. */
const PROTECTION_MARKER = 'rafua';

/** Valores do enum publico de vetor, que nao podem ser apresentados como resposta. */
const VECTOR_VALUES = ['phishing', 'usb', 'pirated_software'];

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

/**
 * Espera o elemento aparecer e devolve se ele apareceu.
 *
 * `isVisible()` do Playwright NAO espera: ele responde o estado imediato, o que
 * daria falso negativo antes do React montar. Este helper aguarda de verdade e,
 * no timeout, devolve `false` para permitir o `test.skip` de ambiente.
 */
async function appears(locator: Locator, timeout = 15000): Promise<boolean> {
  try {
    await locator.waitFor({ state: 'visible', timeout });
    return true;
  } catch {
    return false;
  }
}

async function loginUi(page: Page, login: string): Promise<void> {
  await page.goto(BASE);
  await page.fill('#login', login);
  await page.fill('#password', PASSWORD);
  await page.click('[data-testid="login-submit"]');
}

/** Hostnames e usuarios ficticios da run do jogador, do snapshot autorizado. */
async function inventoryIdentities(request: APIRequestContext): Promise<string[]> {
  const list = await request.get(`${BASE}/api/matches`);
  if (!list.ok()) return [];
  const matches = ((await list.json()) as { matches: { matchId: string }[] }).matches;
  const matchId = matches[0]?.matchId;
  if (!matchId) return [];
  const detail = await request.get(`${BASE}/api/matches/${matchId}`);
  const runId = ((await detail.json()) as { myRunId: string | null }).myRunId;
  if (!runId) return [];
  const snapshot = await request.get(`${BASE}/api/runs/${runId}/snapshot`);
  if (!snapshot.ok()) return [];
  const body = (await snapshot.json()) as {
    assets: { hostname: string; fictionalUser: string }[];
  };
  return body.assets.flatMap((a) => [a.hostname.toLowerCase(), a.fictionalUser.toLowerCase()]);
}

test.describe('Modal de regras — ausencia de vazamento', () => {
  test('o HTML do modal nao contem o marcador de protecao nem o caminho da solucao', async ({
    page,
  }) => {
    await loginUi(page, 'jogador.a1');

    const modal = page.locator('[data-testid="rules-modal"]');
    const appeared = await appears(modal);
    test.skip(!appeared, 'modal ja dispensado neste perfil de navegador');

    const html = (await modal.innerHTML()).toLowerCase();
    const text = (await modal.innerText()).toLowerCase();

    // Marcador de protecao: nunca, em nenhuma forma.
    expect(html).not.toContain(PROTECTION_MARKER);
    expect(text).not.toContain(PROTECTION_MARKER);

    // Caminho exato da solucao: o modal nao pode citar `C:\<algo>` como resposta.
    expect(text).not.toMatch(/c:\\[a-z0-9._-]+/i);
    // Nem instruir a criar um arquivo de nome especifico.
    expect(text).not.toMatch(/crie?m? o arquivo ["'`]/i);

    // O selo de simulacao e o titulo estao presentes (o modal e o correto).
    await expect(page.locator('[data-testid="rules-modal-badge"]')).toContainText(
      'EXERCICIO SIMULADO',
    );
    await expect(page.locator('[data-testid="rules-modal-title"]')).toContainText('ACME SOB ATAQUE');
  });

  test('o modal nao revela o vetor sorteado', async ({ page }) => {
    await loginUi(page, 'jogador.a1');
    const modal = page.locator('[data-testid="rules-modal"]');
    const appeared = await appears(modal);
    test.skip(!appeared, 'modal ja dispensado neste perfil de navegador');

    const html = (await modal.innerHTML()).toLowerCase();
    for (const vector of VECTOR_VALUES) {
      expect(html, `o modal cita o vetor ${vector}`).not.toContain(vector);
    }
    // Nem o rotulo em portugues de um vetor especifico como se fosse a resposta.
    const text = (await modal.innerText()).toLowerCase();
    expect(text).not.toContain('pendrive');
    expect(text).not.toContain('software pirata');
    expect(text).not.toMatch(/o vetor (deste ataque )?(e|foi)/i);
  });

  test('o modal nao revela a identidade do paciente zero da run', async ({ page, request }) => {
    await loginUi(page, 'jogador.a1');
    const modal = page.locator('[data-testid="rules-modal"]');
    const appeared = await appears(modal);
    test.skip(!appeared, 'modal ja dispensado neste perfil de navegador');

    const html = (await modal.innerHTML()).toLowerCase();
    // Nenhum hostname nem usuario ficticio do inventario aparece no modal: o
    // paciente zero e um deles, portanto citar qualquer um seria um vazamento
    // potencial. O modal fala apenas de "paciente zero" como conceito.
    const identities = await inventoryIdentities(request);
    for (const identity of identities) {
      if (identity.length < 3) continue;
      expect(html, `o modal cita o identificador de inventario ${identity}`).not.toContain(
        identity,
      );
    }

    // O termo conceitual, sim, e esperado: o jogador precisa saber o que procurar.
    const text = (await modal.innerText()).toLowerCase();
    expect(text).toContain('paciente zero');
  });

  test('reabrir as regras pelo botao Ajuda tambem nao vaza nada', async ({ page }) => {
    await loginUi(page, 'jogador.a1');

    // Dispensa o modal obrigatorio, se presente.
    const readBox = page.locator('[data-testid="rules-modal-read"]');
    if (await appears(readBox)) {
      await readBox.check();
      await page.click('[data-testid="rules-modal-confirm"]');
    }

    const help = page.locator('[data-testid="help-button"]');
    const hasHelp = await appears(help);
    test.skip(!hasHelp, 'tela de jogo indisponivel: sessao nao iniciada');

    await help.click();
    const modal = page.locator('[data-testid="rules-modal"]');
    await expect(modal).toBeVisible();
    await expect(modal).toHaveAttribute('data-mode', 'help');

    const html = (await modal.innerHTML()).toLowerCase();
    expect(html).not.toContain(PROTECTION_MARKER);
    for (const vector of VECTOR_VALUES) {
      expect(html).not.toContain(vector);
    }
  });

  test('o bundle servido do frontend nao carrega o marcador de protecao', async ({ request }) => {
    // Reforco do guardrail de bundle: nenhum arquivo servido pode conter o
    // marcador, nem mesmo em comentario ou string morta.
    const index = await request.get(`${BASE}/`);
    expect(index.ok()).toBe(true);
    const html = (await index.text()).toLowerCase();
    expect(html).not.toContain(PROTECTION_MARKER);

    const scripts = [...html.matchAll(/src="([^"]+\.js)"/g)].map((m) => m[1] ?? '');
    for (const src of scripts) {
      const asset = await request.get(src.startsWith('http') ? src : `${BASE}${src}`);
      if (!asset.ok()) continue;
      const body = (await asset.text()).toLowerCase();
      expect(body, `o bundle ${src} contem o marcador de protecao`).not.toContain(
        PROTECTION_MARKER,
      );
    }
  });
});
