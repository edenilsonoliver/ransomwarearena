/**
 * Auditoria final de vazamento de segredo (T112) — equivalente ao AC-32 do
 * documento fonte: "inspecionar APIs/bundle/socket do jogador; nenhum campo
 * privado, fila futura ou dado de outra equipe".
 *
 * DIFERENCA PARA OS GUARDRAILS JA EXISTENTES
 * `assertNoForbiddenFields` (auth-middleware.ts) ja roda inline em cada ponto
 * de saida (snapshot, eventos, logs, investigacao, leaderboard, resultados) e
 * tem testes proprios por modulo. Este arquivo NAO reimplementa esses testes:
 * ele faz uma varredura de ponta a ponta, via HTTP real (`app.inject`, sem
 * porta de rede), jogando uma rodada completa ate `WON_PROTECTION` e
 * verificando o CORPO SERIALIZADO (JSON como realmente sai pela rede) de toda
 * rota publica alcancavel por um jogador, sem confiar em nenhum conhecimento
 * do codigo interno — e assim um teste de regressao que pegaria um vazamento
 * introduzido em QUALQUER rota futura, nao so nas que ja tem teste dedicado.
 *
 * O QUE E GABARITO (nunca pode vazar) VS. O QUE E JOGO (pode aparecer)
 * O nome do marcador de protecao ("rafua") e INTENCIONALMENTE investigavel no
 * SIEM (FR-045/seccao 10.4 do documento fonte) e aparece nos NOMES DE ARQUIVO
 * que a propria equipe cria — isso nao e vazamento, e o proposito do jogo.
 * O que nunca pode aparecer sao os identificadores de CAMPO do gabarito
 * (`patientZeroAssetId`, `vector`, `seed`, `targetOrder`, `truth`) e o valor
 * do vetor sorteado como ENUM (`PHISHING`/`USB`/`PIRATED_SOFTWARE`) fora do
 * debriefing pos-encerramento da PROPRIA equipe.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { buildApp } from '../../../apps/api/src/app.js';
import { openAndMigrate, type DatabaseHandle } from '../../../apps/api/src/db/connection.js';
import { hashPassword } from '../../../apps/api/src/modules/identity/password.js';
import { FORBIDDEN_PLAYER_FIELDS } from '@acme/contracts';

const PASSWORD = 'senha-de-teste-123';

/**
 * Identificadores de campo do gabarito: nunca podem aparecer como CHAVE em
 * nenhum corpo de resposta fora do debriefing da propria equipe (ver acima).
 * Superconjunto de `FORBIDDEN_PLAYER_FIELDS` com os nomes extras que o teste
 * quer caracterizar explicitamente na falha, caso apareçam.
 */
const FORBIDDEN_KEYS = [...FORBIDDEN_PLAYER_FIELDS, 'dedupKey', 'dedup_key', 'chainLink'];

/**
 * NAO confundir com `LOG_SOURCES`: "USB" tambem e um valor legitimo de FONTE de
 * log (um evento de dispositivo removivel, que existe como ruido benigno em
 * TODO cenario, independente do vetor sorteado — ver vector-templates.ts). Por
 * isso esta auditoria nao pode banir a palavra "USB" do corpo da resposta; ela
 * verifica especificamente que nenhuma resposta publica contem um campo
 * chamado `vector` (ou equivalente do gabarito) com um desses valores — essa e
 * a diferenca entre "o jogo tem ruido de pendrive" (esperado) e "o servidor
 * disse qual e o vetor correto" (vazamento).
 */
const VECTOR_ENUM_VALUES = ['PHISHING', 'USB', 'PIRATED_SOFTWARE'];

/** Chaves cujo VALOR, se um dos enums de vetor, caracterizaria vazamento do gabarito. */
const VECTOR_VALUE_KEYS = ['vector', 'entryVector', 'correctVector'];

/** Varre o objeto por uma chave de VETOR cujo valor seja um enum de vetor. */
function findLeakedVectorValues(value: unknown, path = '$'): string[] {
  if (value === null || typeof value !== 'object') return [];
  if (Array.isArray(value)) {
    return value.flatMap((item, i) => findLeakedVectorValues(item, `${path}[${i}]`));
  }
  const hits: string[] = [];
  for (const [key, inner] of Object.entries(value as Record<string, unknown>)) {
    if (VECTOR_VALUE_KEYS.includes(key) && VECTOR_ENUM_VALUES.includes(inner as string)) {
      hits.push(`${path}.${key}=${String(inner)}`);
    }
    hits.push(...findLeakedVectorValues(inner, `${path}.${key}`));
  }
  return hits;
}

interface Session {
  cookie: string;
  csrf: string;
}

/** Varre um corpo de resposta recursivamente por nomes de chave proibidos. */
function findForbiddenKeys(value: unknown, path = '$'): string[] {
  if (value === null || typeof value !== 'object') return [];
  if (Array.isArray(value)) {
    return value.flatMap((item, i) => findForbiddenKeys(item, `${path}[${i}]`));
  }
  const hits: string[] = [];
  for (const [key, inner] of Object.entries(value as Record<string, unknown>)) {
    if (FORBIDDEN_KEYS.includes(key)) hits.push(`${path}.${key}`);
    hits.push(...findForbiddenKeys(inner, `${path}.${key}`));
  }
  return hits;
}

describe('T112 auditoria final: nenhuma rota publica vaza gabarito', () => {
  let dir: string;
  let handle: DatabaseHandle;
  let app: FastifyInstance;

  beforeEach(async () => {
    process.env.ACME_COOKIE_SECURE = 'false';
    dir = mkdtempSync(join(tmpdir(), 'acme-leak-audit-'));
    handle = await openAndMigrate(join(dir, 'arena.sqlite'));
    ({ app } = await buildApp(handle));
    await app.ready();
  });

  afterEach(async () => {
    await app.close();
    handle.close();
    rmSync(dir, { recursive: true, force: true });
  });

  async function createUser(login: string, role: 'ADMIN' | 'FACILITATOR' | 'PLAYER') {
    const id = randomUUID();
    const now = new Date().toISOString();
    handle.db
      .prepare(
        `INSERT INTO users (id, display_name, login_normalized, password_hash, role, active,
                            must_change_password, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, 1, 0, ?, ?)`,
      )
      .run(id, login, login, await hashPassword(PASSWORD), role, now, now);
    return id;
  }

  async function login(loginName: string): Promise<Session> {
    const res = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { login: loginName, password: PASSWORD },
    });
    expect(res.statusCode, res.body).toBe(200);
    const cookies = res.cookies.map((c) => `${c.name}=${c.value}`).join('; ');
    return { cookie: cookies, csrf: (res.json() as { csrfToken: string }).csrfToken };
  }

  const authed = (s: Session) => ({ cookie: s.cookie, 'x-acme-csrf': s.csrf });

  /** Varre um corpo de resposta e falha com contexto claro se achar algo. */
  function assertClean(label: string, body: unknown): void {
    const keyHits = findForbiddenKeys(body);
    expect(keyHits, `${label}: chaves de gabarito encontradas`).toEqual([]);
    const vectorHits = findLeakedVectorValues(body);
    expect(vectorHits, `${label}: campo de vetor com valor do gabarito`).toEqual([]);
  }

  it('equipe joga uma rodada completa ate a vitoria; nenhuma rota publica expoe o gabarito', async () => {
    await createUser('admin', 'ADMIN');
    const admin = await login('admin');

    // Duas equipes, um jogador cada — o minimo para iniciar (FR-008).
    const teamIds: string[] = [];
    const playerSessions: Session[] = [];
    for (const [teamName, playerLogin] of [
      ['Equipe Alfa', 'jogador.a'],
      ['Equipe Beta', 'jogador.b'],
    ] as const) {
      const userId = await createUser(playerLogin, 'PLAYER');
      const res = await app.inject({
        method: 'POST',
        url: '/api/admin/teams',
        headers: authed(admin),
        payload: { name: teamName, memberIds: [userId] },
      });
      teamIds.push((res.json() as { teamId: string }).teamId);
    }

    const created = await app.inject({
      method: 'POST',
      url: '/api/matches',
      headers: authed(admin),
      payload: { title: 'Auditoria de vazamento', teamIds },
    });
    const matchId = (created.json() as { matchId: string }).matchId;

    const started = await app.inject({
      method: 'POST',
      url: `/api/matches/${matchId}/start`,
      headers: authed(admin),
      payload: {},
    });
    expect(started.statusCode, started.body).toBe(200);

    for (const login_ of ['jogador.a', 'jogador.b']) {
      playerSessions.push(await login(login_));
    }
    const [sessionA] = playerSessions;

    const me = await app.inject({
      method: 'GET',
      url: '/api/auth/me',
      headers: { cookie: sessionA!.cookie },
    });
    const runId = (me.json() as { authorizedRunIds: string[] }).authorizedRunIds[0]!;

    // --- Superficie 1: snapshot inicial, antes de qualquer acao ---
    const snapshot0 = await app.inject({
      method: 'GET',
      url: `/api/runs/${runId}/snapshot`,
      headers: { cookie: sessionA!.cookie },
    });
    expect(snapshot0.statusCode).toBe(200);
    const snap0Body = snapshot0.json() as {
      assets: { assetId: string; condition: string }[];
    };
    assertClean('snapshot inicial', snap0Body);

    // Proteger todos os ativos de negocio (10 PCs + ERP) com o marcador
    // correto para alcancar WON_PROTECTION e exercitar diagnostico/resultados.
    const businessAssets = snap0Body.assets.filter(
      (a) => (a as unknown as { role: string }).role !== 'SECURITY_CONSOLE' &&
        (a as unknown as { role: string }).role !== 'SIEM_CONSOLE',
    );
    for (const asset of businessAssets) {
      const res = await app.inject({
        method: 'POST',
        url: `/api/runs/${runId}/commands`,
        headers: authed(sessionA!),
        payload: {
          commandId: randomUUID(),
          type: 'CREATE_FILE',
          assetId: asset.assetId,
          payload: { name: 'rafua' },
        },
      });
      // Uma janela de ataque pode ter criptografado o ativo antes da criacao;
      // o que importa para esta auditoria e que NENHUMA resposta, aceita ou
      // rejeitada, vaze gabarito — nao o resultado de jogo em si.
      assertClean(`CREATE_FILE em ${asset.assetId}`, res.json());
    }

    // --- Superficie 2: SIEM (o nome do marcador PODE aparecer aqui, de
    // proposito — e a pista investigavel; so as CHAVES de gabarito nao podem) ---
    const logs = await app.inject({
      method: 'GET',
      url: `/api/runs/${runId}/logs?page=1`,
      headers: { cookie: sessionA!.cookie },
    });
    expect(logs.statusCode).toBe(200);
    assertClean('logs do SIEM', logs.json());

    // --- Superficie 3: investigacao e diagnostico (incorreto e correto) ---
    const investigation0 = await app.inject({
      method: 'GET',
      url: `/api/runs/${runId}/investigation`,
      headers: { cookie: sessionA!.cookie },
    });
    assertClean('investigation (vazio)', investigation0.json());

    const wrongGuess = businessAssets[0]!.assetId;
    const wrongDiagnosis = await app.inject({
      method: 'POST',
      url: `/api/runs/${runId}/commands`,
      headers: authed(sessionA!),
      payload: {
        commandId: randomUUID(),
        type: 'SUBMIT_DIAGNOSIS',
        payload: {
          patientZeroAssetId: wrongGuess,
          vector: 'USB',
          evidenceIds: ['ev-1', 'ev-2'],
          justification: 'Tentativa deliberadamente incorreta para a auditoria.',
        },
      },
    });
    assertClean('diagnostico incorreto', wrongDiagnosis.json());

    // --- Superficie 4: leaderboard durante a sessao (equipe B ainda ativa) ---
    const board = await app.inject({
      method: 'GET',
      url: `/api/matches/${matchId}/leaderboard`,
      headers: { cookie: sessionA!.cookie },
    });
    expect(board.statusCode).toBe(200);
    assertClean('leaderboard', board.json());

    // --- Superficie 5: resultados antes do encerramento global (deve ser
    // recusado, mas mesmo o corpo da recusa nao pode conter gabarito) ---
    const resultsBeforeEnd = await app.inject({
      method: 'GET',
      url: `/api/matches/${matchId}/results`,
      headers: { cookie: sessionA!.cookie },
    });
    assertClean('results antes do fim global', resultsBeforeEnd.json());

    // --- Superficie 6: health check nao vaza NADA de equipes/sessoes ---
    const health = await app.inject({ method: 'GET', url: '/api/health' });
    expect(health.statusCode).toBe(200);
    const healthBody = health.json() as Record<string, unknown>;
    assertClean('health check', healthBody);
    expect(JSON.stringify(healthBody)).not.toMatch(/team|equipe|score|match|run/i);

    // --- Superficie 7: rota inexistente / erro 404 nao vaza stack nem dado ---
    const notFound = await app.inject({
      method: 'GET',
      url: `/api/runs/${randomUUID()}/snapshot`,
      headers: { cookie: sessionA!.cookie },
    });
    expect(notFound.statusCode).toBe(404);
    assertClean('404 de run inexistente', notFound.json());
    expect(notFound.body).not.toMatch(/at\s+\S+\.ts:\d+/); // sem stack trace

    // --- Superficie 8: assets/:assetId e arquivos de um ativo ---
    const assetDetail = await app.inject({
      method: 'GET',
      url: `/api/runs/${runId}/assets/${businessAssets[0]!.assetId}`,
      headers: { cookie: sessionA!.cookie },
    });
    assertClean('detalhe de ativo', assetDetail.json());

    const assetFiles = await app.inject({
      method: 'GET',
      url: `/api/runs/${runId}/assets/${businessAssets[0]!.assetId}/files`,
      headers: { cookie: sessionA!.cookie },
    });
    assertClean('arquivos de ativo', assetFiles.json());

    // --- Superficie 9: monitor privado do facilitador (agregado, sem gabarito) ---
    const monitor = await app.inject({
      method: 'GET',
      url: `/api/admin/matches/${matchId}/monitor`,
      headers: authed(admin),
    });
    expect(monitor.statusCode).toBe(200);
    assertClean('monitor do facilitador', monitor.json());

    // --- Isolamento entre equipes: jogador B nunca ve a run de A ---
    const sessionB = playerSessions[1]!;
    const crossTeam = await app.inject({
      method: 'GET',
      url: `/api/runs/${runId}/snapshot`,
      headers: { cookie: sessionB.cookie },
    });
    expect(crossTeam.statusCode).toBe(404);
    assertClean('acesso cruzado entre equipes (404)', crossTeam.json());
  });

  it('listagens administrativas (usuarios/equipes) nunca incluem hash de senha ou token', async () => {
    await createUser('admin', 'ADMIN');
    const admin = await login('admin');
    await createUser('jogador.c', 'PLAYER');

    const users = await app.inject({
      method: 'GET',
      url: '/api/admin/users',
      headers: authed(admin),
    });
    expect(users.statusCode).toBe(200);
    assertClean('admin/users', users.json());
    expect(users.body.toLowerCase()).not.toContain('passwordhash');
    expect(users.body.toLowerCase()).not.toContain('password_hash');

    const teams = await app.inject({
      method: 'GET',
      url: '/api/admin/teams',
      headers: authed(admin),
    });
    expect(teams.statusCode).toBe(200);
    assertClean('admin/teams', teams.json());
  });

  it('o bundle de producao do frontend nao contem nenhuma chave PURAMENTE privada do servidor', async () => {
    // Complementa a varredura de runtime: confirma que o texto estatico do
    // bundle (apps/web/dist) tambem nao reintroduz um vazamento por constante
    // de string compartilhada incorretamente entre backend e frontend.
    //
    // IMPORTANTE: `patientZeroAssetId` e `vector` SAO esperados no bundle —
    // sao os nomes de campo do PAYLOAD que o jogador preenche e envia no
    // formulario de diagnostico (`SUBMIT_DIAGNOSIS`, packages/contracts/src/
    // commands.ts). O jogador precisa poder digitar seu PALPITE; o que nunca
    // pode acontecer e o SERVIDOR devolver esses campos preenchidos com a
    // resposta certa antes de o jogador acertar — isso ja e coberto pela
    // varredura de runtime no teste acima (assertClean em todas as rotas).
    // Aqui so verificamos as chaves que sao EXCLUSIVAMENTE privadas do motor
    // e nunca deveriam ser conhecidas pelo cliente de forma alguma, nem como
    // nome de campo de payload de comando.
    //
    // Excecao adicional (US3, rota administrativa de gabarito): o bundle
    // tambem contem a substring "truth" porque a tela admin consome a rota
    // `GET /admin/runs/:runId/scenario-truth` (ver facilitator-monitor-routes.ts)
    // e tem `data-testid="scenario-truth-..."` — tudo isso e nome de ROTA/UI
    // administrativa, nunca o VALOR do gabarito. Por isso o fragmento solto
    // `'truth'` saiu desta lista (falso positivo garantido); o que continua
    // proibido e `truth_json`, nome exato da coluna/campo interno que nunca
    // deveria ser serializado para o cliente, em nenhum DTO.
    const SERVER_ONLY_KEYS = [
      'seed',
      'targetOrder',
      'target_order_json',
      'truth_json',
      'isWinningFile',
      'protectionMarkerName',
      'scheduledEvents',
      'passwordHash',
      'password_hash',
      'tokenHash',
      'token_hash',
      'dedupKey',
      'dedup_key',
      'chainLink',
    ];
    const { existsSync, readdirSync, readFileSync } = await import('node:fs');
    const { join: joinPath } = await import('node:path');
    const distDir = joinPath(process.cwd(), 'apps/web/dist');
    if (!existsSync(distDir)) {
      // Build de producao nao gerada neste ambiente de teste: nao e uma falha
      // deste teste (T104/outras tarefas ja cobrem o build em CI), apenas uma
      // condicao que pula a checagem complementar.
      return;
    }
    const assetsDir = joinPath(distDir, 'assets');
    const jsFiles = existsSync(assetsDir)
      ? readdirSync(assetsDir).filter((f) => f.endsWith('.js'))
      : [];
    expect(jsFiles.length, 'build de producao presente mas sem arquivo .js').toBeGreaterThan(0);
    for (const file of jsFiles) {
      const content = readFileSync(joinPath(assetsDir, file), 'utf8');
      for (const key of SERVER_ONLY_KEYS) {
        expect(content.includes(key), `bundle ${file} contem a chave exclusiva do servidor "${key}"`).toBe(
          false,
        );
      }
    }
  });
});
