/**
 * T079 — E2E do fluxo administrativo completo (User Story 3).
 *
 * Percurso: login do administrador -> cadastro de usuarios -> cadastro de duas
 * equipes com integrantes -> criacao de sessao com UMA equipe (inicio bloqueado)
 * -> criacao de sessao com DUAS equipes (inicio liberado) -> lobby do jogador
 * com o botao "Li as regras e estou pronto".
 *
 * PRE-REQUISITO: servidor em execucao servindo a build de `apps/web` na mesma
 * origem, e um administrador conhecido (bootstrap por
 * `ACME_BOOTSTRAP_LOGIN`/`ACME_BOOTSTRAP_PASSWORD`, ver bootstrap-admin.ts).
 * Sem servidor, a suite e marcada como skipped em vez de falhar.
 */
import { expect, test, type Page } from '@playwright/test';

const BASE = process.env.E2E_BASE_URL ?? 'http://localhost:3000';
const ADMIN_LOGIN = process.env.ACME_BOOTSTRAP_LOGIN ?? 'admin';
const ADMIN_PASSWORD = process.env.ACME_BOOTSTRAP_PASSWORD ?? 'senha-de-teste-123';
const PASSWORD = 'senha-de-teste-123';

/** Sufixo por execucao: logins e nomes de equipe sao unicos globalmente. */
const TAG = Date.now().toString(36).slice(-6);

let serverUp = false;

test.beforeAll(async ({ request }) => {
  try {
    serverUp = (await request.get(`${BASE}/api/health`)).ok();
  } catch {
    serverUp = false;
  }
});

test.beforeEach(() => {
  test.skip(
    !serverUp,
    `Servidor nao disponivel em ${BASE}. Inicie a API com a build do frontend para rodar o E2E.`,
  );
});

async function loginUi(page: Page, login: string, password: string): Promise<void> {
  await page.goto(BASE);
  await page.locator('#login').fill(login);
  await page.locator('#password').fill(password);
  await page.getByTestId('login-submit').click();
}

test.describe('fluxo administrativo de cadastro e sessao', () => {
  test('cadastra usuarios/equipes, bloqueia inicio com uma equipe e libera com duas', async ({
    page,
  }) => {
    await loginUi(page, ADMIN_LOGIN, ADMIN_PASSWORD);

    // O bootstrap exige troca de senha no primeiro acesso.
    if (await page.getByTestId('change-password-screen').isVisible().catch(() => false)) {
      await page.locator('#current-password').fill(ADMIN_PASSWORD);
      await page.locator('#new-password').fill(PASSWORD);
      await page.getByTestId('change-password-submit').click();
    }

    await expect(page.getByTestId('user-admin-panel')).toBeVisible();

    // --- Cadastro de dois jogadores ---
    const players = [`e2e-a-${TAG}`, `e2e-b-${TAG}`];
    for (const login of players) {
      await page.getByTestId('new-user-name').fill(login);
      await page.getByTestId('new-user-login').fill(login);
      await page.getByTestId('new-user-password').fill(PASSWORD);
      await page.getByTestId('new-user-role').selectOption('PLAYER');
      await page.getByTestId('create-user-submit').click();
      await expect(page.getByTestId(`user-row-${login}`)).toBeVisible();
    }

    // --- Cadastro de duas equipes, uma integrante cada ---
    const teams = [`Equipe E2E A ${TAG}`, `Equipe E2E B ${TAG}`];
    for (const name of teams) {
      await page.getByTestId('new-team-name').fill(name);
      await page.getByTestId('create-team-submit').click();
      await expect(page.getByTestId('team-admin-panel')).toContainText(name);
    }

    for (const [index, name] of teams.entries()) {
      const row = page.locator('[data-testid^="team-row-"]', { hasText: name });
      await row.getByRole('button', { name: 'Editar integrantes' }).click();
      await row.locator('label', { hasText: players[index]! }).locator('input').check();
      await row.locator('[data-testid^="save-members-"]').click();
      await expect(row).toContainText(players[index]!);
    }

    // --- Sessao com UMA equipe: inicio bloqueado (FR-008) ---
    await page.getByTestId('new-match-title').fill(`Sessao incompleta ${TAG}`);
    const teamAId = await page
      .locator('[data-testid^="team-row-"]', { hasText: teams[0]! })
      .getAttribute('data-testid');
    const teamAUuid = teamAId!.replace('team-row-', '');
    await page.getByTestId(`match-team-${teamAUuid}`).check();
    await page.getByTestId('create-match-submit').click();

    await expect(page.getByTestId('eligibility-status')).toContainText('Inicio bloqueado');
    await expect(page.getByTestId('start-match')).toBeDisabled();

    // --- Sessao com DUAS equipes: inicio liberado ---
    const teamBId = await page
      .locator('[data-testid^="team-row-"]', { hasText: teams[1]! })
      .getAttribute('data-testid');
    const teamBUuid = teamBId!.replace('team-row-', '');

    await page.getByTestId('new-match-title').fill(`Sessao valida ${TAG}`);
    await page.getByTestId(`match-team-${teamAUuid}`).check();
    await page.getByTestId(`match-team-${teamBUuid}`).check();
    await page.getByTestId('create-match-submit').click();

    await expect(page.getByTestId('eligibility-status')).toContainText(
      'Condicao minima satisfeita',
    );
    await expect(page.getByTestId('start-match')).toBeEnabled();

    // O lobby do monitor lista os integrantes das duas equipes aguardando.
    const monitor = page.getByTestId('match-monitor');
    await expect(monitor).toContainText(players[0]!);
    await expect(monitor).toContainText(players[1]!);
    await expect(monitor).toContainText('aguardando');
  });

  test('jogador ve o lobby e confirma prontidao antes do inicio', async ({ page, context }) => {
    // Reaproveita o cadastro do teste anterior (execucao serial, workers: 1).
    await context.clearCookies();
    await loginUi(page, `e2e-a-${TAG}`, PASSWORD);

    await expect(page.getByTestId('lobby-screen')).toBeVisible();
    await expect(page.getByTestId('lobby-status')).toContainText('LOBBY');
    // O cronometro nao corre no lobby (FR-011).
    await expect(page.getByTestId('lobby-screen')).toContainText('cronometro esta parado');

    const ready = page.getByTestId('ready-button');
    await expect(ready).toHaveText('Li as regras e estou pronto');
    await ready.click();
    await expect(ready).toHaveText('Prontidao confirmada');
  });
});
