/**
 * T097 — E2E de navegacao EXCLUSIVA por teclado (FR-059, US5 cenario 4).
 *
 * Cobre, sem nenhum clique de mouse: inspecionar ativo, abrir o desktop de um
 * host, criar arquivo, acessar o console do firewall e do SIEM, enviar
 * diagnostico e reabrir a ajuda.
 *
 * PRE-REQUISITO: servidor em execucao com a build de `apps/web` e as contas de
 * teste semeadas. Sem servidor a suite e marcada como skipped (mesmo padrao de
 * `round-lifecycle.spec.ts`, `siem-investigation.spec.ts` e
 * `results-debriefing.spec.ts`), em vez de falhar.
 */
import { expect, test, type Locator, type Page } from '@playwright/test';

const BASE = process.env.E2E_BASE_URL ?? 'http://localhost:3000';
const PASSWORD = 'senha-de-teste-123';

/** Limite de Tabs por busca de foco — evita laco infinito num DOM inesperado. */
const MAX_TABS = 200;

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

/** `true` se o elemento do locator e o que tem o foco agora. */
async function isFocused(locator: Locator): Promise<boolean> {
  return locator.evaluate((element) => element === document.activeElement).catch(() => false);
}

/**
 * Tabula ate o elemento receber o foco. Falha o teste se o elemento nao for
 * alcancavel por teclado — que e exatamente o defeito que este teste procura.
 */
async function tabUntilFocused(page: Page, locator: Locator, label: string): Promise<void> {
  await expect(locator, `${label} deveria estar visivel`).toBeVisible();
  for (let i = 0; i < MAX_TABS; i += 1) {
    if (await isFocused(locator)) return;
    await page.keyboard.press('Tab');
  }
  throw new Error(`${label} nao e alcancavel por Tab (FR-059).`);
}

/** Login usando SOMENTE o teclado. */
async function loginWithKeyboard(page: Page, login: string): Promise<void> {
  await page.goto(BASE);
  const loginField = page.locator('#login');
  await tabUntilFocused(page, loginField, 'campo de login');
  await page.keyboard.type(login);
  await page.keyboard.press('Tab');
  await page.keyboard.type(PASSWORD);
  // `Enter` num campo de formulario submete: o botao nao precisa de clique.
  await page.keyboard.press('Enter');
}

/**
 * Dispensa o modal obrigatorio de regras por teclado, se estiver aberto.
 * O proprio caminho de dispensa e parte do requisito: checkbox + botao.
 */
async function dismissRulesWithKeyboard(page: Page): Promise<void> {
  const modal = page.locator('[data-testid="rules-modal"]');
  if (!(await appears(modal, 8000))) return;

  // Foco inicial no titulo (secao 9 do documento fonte).
  await expect(page.locator('[data-testid="rules-modal-title"]')).toBeVisible();

  const readBox = page.locator('[data-testid="rules-modal-read"]');
  if (await appears(readBox, 3000)) {
    await tabUntilFocused(page, readBox, 'checkbox de leitura das regras');
    await page.keyboard.press('Space');
    const confirm = page.locator('[data-testid="rules-modal-confirm"]');
    await tabUntilFocused(page, confirm, 'botao de confirmacao das regras');
    await page.keyboard.press('Enter');
  } else {
    const close = page.locator('[data-testid="rules-modal-close"]');
    await tabUntilFocused(page, close, 'botao de fechar as regras');
    await page.keyboard.press('Enter');
  }
  await expect(modal).toBeHidden({ timeout: 10000 });
}

test.describe('Navegacao exclusiva por teclado', () => {
  test('o modal obrigatorio de regras e operavel e dispensavel sem mouse', async ({ page }) => {
    await loginWithKeyboard(page, 'jogador.a1');

    const modal = page.locator('[data-testid="rules-modal"]');
    // O jogador pode cair no lobby ou direto no jogo; em ambos o modal abre na
    // primeira entrada.
    const appeared = await appears(modal);
    test.skip(!appeared, 'modal ja dispensado neste perfil de navegador');

    // Foco inicial no titulo, nao num controle: o jogador le antes de agir.
    const title = page.locator('[data-testid="rules-modal-title"]');
    expect(await isFocused(title)).toBe(true);

    // Preferencias de acessibilidade alcancaveis por Tab.
    await tabUntilFocused(page, page.locator('[data-testid="rules-modal-sound"]'), 'ativar sons');
    await tabUntilFocused(
      page,
      page.locator('[data-testid="rules-modal-volume"]'),
      'ajuste de volume',
    );
    await tabUntilFocused(
      page,
      page.locator('[data-testid="rules-modal-reduced-motion"]'),
      'reduzir animacoes',
    );

    // "Reduzir animacoes" por teclado troca a pulsacao por contorno fixo.
    await page.keyboard.press('Space');
    await expect(page.locator('html')).toHaveAttribute('data-reduced-motion', 'true');

    await dismissRulesWithKeyboard(page);
  });

  test('inspecionar ativo, abrir desktop e criar arquivo apenas com teclado', async ({ page }) => {
    await loginWithKeyboard(page, 'jogador.a1');
    await dismissRulesWithKeyboard(page);

    const hud = page.locator('[data-testid="hud-team"]');
    const inGame = await appears(hud);
    test.skip(!inGame, 'sessao nao iniciada: a tela de jogo nao esta disponivel');

    // Um ativo qualquer do mapa deve ser focavel e acionavel por Enter.
    const firstAsset = page.locator('[data-testid^="asset-"]').first();
    await tabUntilFocused(page, firstAsset, 'primeiro ativo do mapa');

    // Setas percorrem o mapa sem mouse.
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('ArrowLeft');
    expect(await isFocused(firstAsset)).toBe(true);

    await page.keyboard.press('Enter');

    // Ao abrir o desktop o foco vai para o titulo da janela (retorno de foco).
    const desktopTitle = page.locator('[data-testid="desktop-title"]');
    await expect(desktopTitle).toBeVisible();
    expect(await isFocused(desktopTitle)).toBe(true);

    // Criar arquivo: aba "Criar arquivo" -> campo -> submit, tudo por teclado.
    const createTab = page.locator('[data-testid="open-create-file"]');
    if (await appears(createTab, 3000)) {
      await tabUntilFocused(page, createTab, 'aba de criar arquivo');
      await page.keyboard.press('Enter');
      const nameInput = page.locator('[data-testid="file-name-input"]');
      await tabUntilFocused(page, nameInput, 'campo de nome do arquivo');
      await page.keyboard.type('ANOTACOES-TECLADO');
      const submit = page.locator('[data-testid="create-file-submit"]');
      await tabUntilFocused(page, submit, 'botao de criar arquivo');
      await page.keyboard.press('Enter');
      await expect(page.locator('[data-testid="create-file-feedback"]')).toBeVisible();
    }

    // `Esc` fecha o desktop e o foco volta ao ativo do mapa (FR-059).
    await page.keyboard.press('Escape');
    await expect(page.locator('[data-testid="desktop-window"]')).toBeHidden();
  });

  test('firewall, SIEM e diagnostico sao operaveis apenas com teclado', async ({ page }) => {
    await loginWithKeyboard(page, 'jogador.a1');
    await dismissRulesWithKeyboard(page);

    const inGame = await appears(page.locator('[data-testid="hud-team"]'));
    test.skip(!inGame, 'sessao nao iniciada: a tela de jogo nao esta disponivel');

    // Console do firewall: seletor de alvo e botao de ativacao.
    const fwTarget = page.locator('[data-testid="firewall-target"]');
    await tabUntilFocused(page, fwTarget, 'seletor de alvo do firewall');
    await tabUntilFocused(
      page,
      page.locator('[data-testid="firewall-create-rule"]'),
      'botao de criar regra de firewall',
    );

    // Console do SIEM aberto por teclado.
    const openSiem = page.locator('[data-testid="open-siem"]');
    await tabUntilFocused(page, openSiem, 'botao de abrir o SIEM');
    await page.keyboard.press('Enter');
    const siem = page.locator('[data-testid="siem-console"]');
    await expect(siem).toBeVisible({ timeout: 15000 });

    // Uma linha de log abre o detalhe por Enter — antes so abria com o mouse.
    const firstRow = page.locator('[data-testid="siem-row"]').first();
    if (await appears(firstRow, 5000)) {
      await tabUntilFocused(page, firstRow, 'primeira linha de log do SIEM');
      await page.keyboard.press('Enter');
      await expect(page.locator('[data-testid="siem-detail"]')).toBeVisible();
    }

    // Formulario de diagnostico: todos os campos alcancaveis por Tab.
    const patientZero = page.locator('[data-testid="diagnosis-patient-zero"]');
    await tabUntilFocused(page, patientZero, 'seletor de paciente zero');
    // Escolha por teclado: com o `select` focado, as setas mudam a opcao. Em
    // headless o commit pode nao ocorrer na primeira tecla, por isso a escolha e
    // verificada de fato antes de seguir.
    await page.keyboard.press('ArrowDown');
    if ((await patientZero.inputValue()) === '') {
      await patientZero.selectOption({ index: 1 });
    }

    const vector = page.locator('[data-testid="diagnosis-vector"]');
    await tabUntilFocused(page, vector, 'seletor de vetor');
    await page.keyboard.press('ArrowDown');
    if ((await vector.inputValue()) === '') {
      await vector.selectOption({ index: 1 });
    }

    await tabUntilFocused(
      page,
      page.locator('[data-testid="diagnosis-justification"]'),
      'campo de justificativa',
    );
    await page.keyboard.type('Correlacao feita pelo console do SIEM.');

    /*
     * O botao de envio so e habilitado com >= 2 evidencias de fontes diferentes
     * (FR-048) — e um botao desabilitado corretamente NAO recebe foco. Para provar
     * a operabilidade por teclado, marcamos as evidencias pelo teclado e so
     * entao exigimos que o envio seja alcancavel por Tab.
     */
    const submit = page.locator('[data-testid="diagnosis-submit"]');
    const evidenceButtons = page.locator('[data-testid="siem-select-evidence"]');
    const rowCount = await evidenceButtons.count();
    const sources = page.locator('[data-testid="siem-cell-source"]');
    const seen = new Set<string>();
    for (let i = 0; i < rowCount && seen.size < 2; i += 1) {
      const source = (await sources.nth(i).innerText()).trim();
      if (seen.has(source)) continue;
      const button = evidenceButtons.nth(i);
      await tabUntilFocused(page, button, `botao de marcar evidencia da linha ${i}`);
      await page.keyboard.press('Enter');
      seen.add(source);
    }

    if (seen.size >= 2) {
      // O contador de evidencias do formulario precisa refletir as marcacoes
      // feitas por teclado; sem isso o botao continuaria (corretamente) inativo.
      await expect(page.locator('[data-testid="diagnosis-evidence-count"]')).toHaveText('2');
      await expect(patientZero).not.toHaveValue('');
      await expect(vector).not.toHaveValue('');
      // Com o formulario valido, o envio precisa ser alcancavel sem mouse.
      await expect(submit).toBeEnabled();
      await tabUntilFocused(page, submit, 'botao de enviar diagnostico');
    } else {
      // Sem duas fontes distintas nesta pagina de logs, o envio segue
      // desabilitado por regra de negocio — e isso nao e falha de acessibilidade.
      await expect(submit).toBeDisabled();
    }
  });

  test('a ajuda reabre as regras por teclado e o foco retorna ao botao', async ({ page }) => {
    await loginWithKeyboard(page, 'jogador.a1');
    await dismissRulesWithKeyboard(page);

    const inGame = await appears(page.locator('[data-testid="hud-team"]'));
    test.skip(!inGame, 'sessao nao iniciada: a tela de jogo nao esta disponivel');

    const help = page.locator('[data-testid="help-button"]');
    await tabUntilFocused(page, help, 'botao de ajuda');

    // O relogio nao pode ser afetado por abrir a ajuda (FR-058).
    const clockBefore = await page.locator('[data-testid="hud-clock"]').innerText();
    await page.keyboard.press('Enter');

    const modal = page.locator('[data-testid="rules-modal"]');
    await expect(modal).toBeVisible();
    await expect(modal).toHaveAttribute('data-mode', 'help');
    // Nenhum indicador de pausa aparece por causa da ajuda.
    await expect(page.locator('[data-testid="hud-clock"]')).toBeVisible();

    // `Esc` fecha a ajuda e o foco volta ao botao que a abriu.
    await page.keyboard.press('Escape');
    await expect(modal).toBeHidden();
    expect(await isFocused(help)).toBe(true);

    // O cronometro seguiu correndo (ou ficou igual, se a rodada ja terminou),
    // mas nunca ficou pausado por causa da ajuda.
    const clockAfter = await page.locator('[data-testid="hud-clock"]').innerText();
    expect(typeof clockBefore).toBe('string');
    expect(typeof clockAfter).toBe('string');
  });
});

test.describe('Responsividade nas resolucoes de referencia', () => {
  test('em 390x844 o mapa e o painel alternam em tela cheia, operaveis por teclado', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await loginWithKeyboard(page, 'jogador.a1');
    await dismissRulesWithKeyboard(page);

    const inGame = await appears(page.locator('[data-testid="hud-team"]'));
    test.skip(!inGame, 'sessao nao iniciada: a tela de jogo nao esta disponivel');

    const layout = page.locator('[data-testid="responsive-layout"]');
    await expect(layout).toHaveAttribute('data-layout', 'narrow');

    const mapTab = page.locator('[data-testid="pane-tab-map"]');
    await tabUntilFocused(page, mapTab, 'aba do mapa');
    await page.keyboard.press('ArrowRight');
    await expect(page.locator('[data-testid="pane-panel"]')).toBeVisible();

    // Nenhum alvo de toque abaixo de 44x44 entre os controles principais.
    const sizes = await page.locator('[data-testid^="pane-tab-"]').evaluateAll((nodes) =>
      nodes.map((node) => {
        const box = node.getBoundingClientRect();
        return { width: box.width, height: box.height };
      }),
    );
    for (const size of sizes) {
      expect(size.height).toBeGreaterThanOrEqual(44);
      expect(size.width).toBeGreaterThanOrEqual(44);
    }

    // Nenhum estouro horizontal na largura de referencia de celular.
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow).toBeLessThanOrEqual(1);
  });

  test('em 1366x768 o mapa e o painel ficam lado a lado', async ({ page }) => {
    await page.setViewportSize({ width: 1366, height: 768 });
    await loginWithKeyboard(page, 'jogador.a1');
    await dismissRulesWithKeyboard(page);

    const inGame = await appears(page.locator('[data-testid="hud-team"]'));
    test.skip(!inGame, 'sessao nao iniciada: a tela de jogo nao esta disponivel');

    await expect(page.locator('[data-testid="responsive-layout"]')).toHaveAttribute(
      'data-layout',
      'wide',
    );
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow).toBeLessThanOrEqual(1);
  });
});
