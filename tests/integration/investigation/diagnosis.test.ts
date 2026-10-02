/**
 * T068 — Formulario de diagnostico (FR-048, FR-049, FR-050, FR-051).
 *
 * Banco real, motor real, relogio de jogo controlado pelo harness. O gabarito e
 * lido aqui APENAS para montar a submissao correta do teste (o servidor e quem
 * valida); nenhuma rota devolve esses dados ao cliente.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { ATTACK_VECTORS, type AttackVector, type CommandEnvelope } from '@acme/contracts';
import {
  advanceTo,
  createHarness,
  startTwoTeamMatch,
  type Harness,
  type StartedMatch,
} from '../harness.js';
import { InvestigationQueryService } from '../../../apps/api/src/modules/investigation/draft-service.js';
import { DIAGNOSIS_COOLDOWN_MS, MAX_DIAGNOSIS_ATTEMPTS } from '../../../apps/api/src/modules/investigation/diagnosis-handler.js';
import { SiemQueryService } from '../../../apps/api/src/modules/siem/siem-routes.js';

let h: Harness;
let match: StartedMatch;

beforeEach(async () => {
  h = await createHarness();
  match = startTwoTeamMatch(h, undefined);
});

afterEach(() => h.cleanup());

/** Gabarito da run — leitura direta do banco, exclusiva do teste. */
function truthOf(runId: string): { patientZeroAssetId: string; vector: AttackVector } {
  const row = h.handle.db
    .prepare('SELECT patient_zero_asset_id AS pz, vector FROM run_scenarios WHERE run_id = ?')
    .get(runId) as { pz: string; vector: AttackVector };
  return { patientZeroAssetId: row.pz, vector: row.vector };
}

/** Duas evidencias de FONTES DIFERENTES pertencentes a run (FR-048). */
function twoEvidenceIds(runId: string): string[] {
  const rows = h.handle.db
    .prepare(
      `SELECT id, source FROM simulated_logs WHERE run_id = ? GROUP BY source ORDER BY source LIMIT 2`,
    )
    .all(runId) as { id: string; source: string }[];
  expect(new Set(rows.map((r) => r.source)).size).toBe(2);
  return rows.map((r) => r.id);
}

function submit(
  runId: string,
  actorId: string,
  body: {
    patientZeroAssetId: string;
    vector: AttackVector;
    evidenceIds?: string[];
    justification?: string;
    fictionalUser?: string;
  },
  commandId = randomUUID(),
) {
  const envelope: CommandEnvelope = {
    commandId,
    type: 'SUBMIT_DIAGNOSIS',
    payload: {
      patientZeroAssetId: body.patientZeroAssetId,
      vector: body.vector,
      evidenceIds: body.evidenceIds ?? twoEvidenceIds(runId),
      justification: body.justification ?? 'A cadeia causal aponta este host como origem.',
      ...(body.fictionalUser ? { fictionalUser: body.fictionalUser } : {}),
    },
  };
  return h.dispatcher.dispatch(envelope, { runId, matchId: match.matchId, actorId: actorId });
}

/** Um vetor diferente do correto, para montar submissao incorreta. */
function wrongVector(correct: AttackVector): AttackVector {
  return ATTACK_VECTORS.find((v) => v !== correct)!;
}

/** Um PC de negocio que nao e o paciente zero. */
function wrongPatientZero(runId: string, correctId: string): string {
  const row = h.handle.db
    .prepare(
      `SELECT id FROM assets WHERE run_id = ? AND role = 'BUSINESS_PC' AND id <> ? LIMIT 1`,
    )
    .get(runId, correctId) as { id: string };
  return row.id;
}

/** Instante de jogo da ultima tentativa registrada (base real do cooldown). */
function lastAttemptGameMs(runId: string): number {
  const row = h.handle.db
    .prepare(
      `SELECT submitted_at_game_ms AS ms FROM investigation_attempts
        WHERE run_id = ? ORDER BY submitted_at_game_ms DESC LIMIT 1`,
    )
    .get(runId) as { ms: number } | undefined;
  return row?.ms ?? 0;
}

describe('diagnostico correto (FR-049, FR-051)', () => {
  it('concede 500 pontos e devolve DIAGNOSIS_CORRECT', () => {
    const { runId } = match.teamA;
    const truth = truthOf(runId);
    const before = h.snapshots.buildSnapshot(runId).score;

    const receipt = submit(runId, match.teamA.players[0]!, truth);

    expect(receipt.result).toBe('DIAGNOSIS_CORRECT');
    expect(receipt.accepted).toBe(true);
    expect(receipt.pointsAwarded).toBe(500);
    expect(h.snapshots.buildSnapshot(runId).score).toBe(before + 500);
  });

  it('concede os 500 pontos UMA UNICA VEZ por equipe/rodada', () => {
    const { runId } = match.teamA;
    const truth = truthOf(runId);

    const first = submit(runId, match.teamA.players[0]!, truth);
    expect(first.pointsAwarded).toBe(500);
    const scoreAfterFirst = h.snapshots.buildSnapshot(runId).score;

    // Segundo envio correto por OUTRO jogador da mesma equipe, commandId novo.
    const second = submit(runId, match.teamA.players[1]!, truth);
    expect(second.result).toBe('DIAGNOSIS_CORRECT');
    expect(second.pointsAwarded).toBe(0);
    expect(h.snapshots.buildSnapshot(runId).score).toBe(scoreAfterFirst);
  });

  it('um retry com o MESMO commandId devolve o recibo original sem pontuar de novo', () => {
    const { runId } = match.teamA;
    const truth = truthOf(runId);
    const commandId = randomUUID();
    const evidenceIds = twoEvidenceIds(runId);

    const first = submit(runId, match.teamA.players[0]!, { ...truth, evidenceIds }, commandId);
    const retry = submit(runId, match.teamA.players[0]!, { ...truth, evidenceIds }, commandId);

    expect(retry).toEqual(first);
    expect(h.snapshots.buildSnapshot(runId).score).toBe(500);
  });

  it('a pontuacao de diagnostico soma com a de contencao na mesma rodada (FR-051)', () => {
    const { runId } = match.teamA;
    // Contencao de um host em alerta: +10 pontos.
    // O primeiro alerta vence em `firstAlertMs` (45s por padrao).
    advanceTo(h, match, 50_000);
    const alerted = h.snapshots.buildSnapshot(runId).assets.find((a) => a.condition === 'ALERT');
    expect(alerted).toBeDefined();
    h.dispatcher.dispatch(
      {
        commandId: randomUUID(),
        type: 'FIREWALL_BLOCK',
        assetId: alerted!.assetId,
        payload: { targetIp: alerted!.ip },
      },
      { runId, matchId: match.matchId, actorId: match.teamA.players[0]! },
    );
    const afterContainment = h.snapshots.buildSnapshot(runId).score;
    expect(afterContainment).toBeGreaterThan(0);

    const receipt = submit(runId, match.teamA.players[0]!, truthOf(runId));
    expect(receipt.pointsAwarded).toBe(500);
    // Soma, nao substituicao: o diagnostico nao anula a contencao.
    expect(h.snapshots.buildSnapshot(runId).score).toBe(afterContainment + 500);
  });

  it('o envio do diagnostico nao encerra a rodada (FR-051)', () => {
    const { runId } = match.teamA;
    submit(runId, match.teamA.players[0]!, truthOf(runId));
    expect(h.snapshots.buildSnapshot(runId).status).toBe('ACTIVE');
  });

  it('publica DIAGNOSIS_RESULT apenas no canal da equipe autora', () => {
    const received: { runId: string; type: string }[] = [];
    h.publisher.subscribe(match.teamA.runId, (e) => received.push({ runId: e.runId, type: e.type }));
    h.publisher.subscribe(match.teamB.runId, (e) => received.push({ runId: e.runId, type: e.type }));

    submit(match.teamA.runId, match.teamA.players[0]!, truthOf(match.teamA.runId));

    const results = received.filter((e) => e.type === 'DIAGNOSIS_RESULT');
    expect(results.length).toBe(1);
    expect(results[0]!.runId).toBe(match.teamA.runId);
  });
});

describe('diagnostico incorreto: mensagem generica, cooldown e limite (FR-050)', () => {
  it('nao concede pontos e nao revela qual campo esta errado', () => {
    const { runId } = match.teamA;
    const truth = truthOf(runId);

    const receipt = submit(runId, match.teamA.players[0]!, {
      patientZeroAssetId: wrongPatientZero(runId, truth.patientZeroAssetId),
      vector: wrongVector(truth.vector),
    });

    expect(receipt.result).toBe('DIAGNOSIS_INCORRECT');
    expect(receipt.pointsAwarded).toBe(0);
    expect(h.snapshots.buildSnapshot(runId).score).toBe(0);

    // A mensagem e generica: nao menciona "paciente zero", "vetor", host nem campo.
    const message = (receipt.message ?? '').toLowerCase();
    expect(message.length).toBeGreaterThan(0);
    for (const leak of ['paciente', 'vetor', 'host', 'campo', 'usuario', 'evidencia']) {
      expect(message, `mensagem revela "${leak}"`).not.toContain(leak);
    }
  });

  it('a mensagem e identica para paciente zero errado e para vetor errado', () => {
    const truthA = truthOf(match.teamA.runId);
    const truthB = truthOf(match.teamB.runId);

    // Equipe A erra somente o paciente zero; equipe B erra somente o vetor.
    const onlyPzWrong = submit(match.teamA.runId, match.teamA.players[0]!, {
      patientZeroAssetId: wrongPatientZero(match.teamA.runId, truthA.patientZeroAssetId),
      vector: truthA.vector,
    });
    const onlyVectorWrong = submit(match.teamB.runId, match.teamB.players[0]!, {
      patientZeroAssetId: truthB.patientZeroAssetId,
      vector: wrongVector(truthB.vector),
    });

    expect(onlyPzWrong.result).toBe('DIAGNOSIS_INCORRECT');
    expect(onlyVectorWrong.result).toBe('DIAGNOSIS_INCORRECT');
    // Indistinguivel: nenhum canal lateral sobre qual campo falhou.
    expect(onlyPzWrong.message).toBe(onlyVectorWrong.message);
  });

  it('aplica cooldown de 60s entre tentativas', () => {
    const { runId } = match.teamA;
    const truth = truthOf(runId);
    const wrong = {
      patientZeroAssetId: wrongPatientZero(runId, truth.patientZeroAssetId),
      vector: wrongVector(truth.vector),
    };

    h.setGameTime(match.matchId, 10_000);
    const first = submit(runId, match.teamA.players[0]!, wrong);
    expect(first.result).toBe('DIAGNOSIS_INCORRECT');
    const base = lastAttemptGameMs(runId);

    // Dentro da janela de 60s: rejeitado por cooldown, sem consumir tentativa.
    h.setGameTime(match.matchId, base + DIAGNOSIS_COOLDOWN_MS - 5_000);
    const tooSoon = submit(runId, match.teamA.players[1]!, wrong);
    expect(tooSoon.result).toBe('REJECTED_COOLDOWN');
    expect(tooSoon.accepted).toBe(false);
    expect(tooSoon.pointsAwarded).toBe(0);

    // Passado o cooldown, uma nova tentativa e avaliada.
    h.setGameTime(match.matchId, base + DIAGNOSIS_COOLDOWN_MS + 1_000);
    const allowed = submit(runId, match.teamA.players[0]!, wrong);
    expect(allowed.result).toBe('DIAGNOSIS_INCORRECT');
  });

  it('o cooldown vale para a EQUIPE, nao por jogador', () => {
    const { runId } = match.teamA;
    const truth = truthOf(runId);
    const wrong = {
      patientZeroAssetId: wrongPatientZero(runId, truth.patientZeroAssetId),
      vector: wrongVector(truth.vector),
    };

    h.setGameTime(match.matchId, 5_000);
    submit(runId, match.teamA.players[0]!, wrong);
    // Outro membro da mesma equipe nao contorna o cooldown (mesmo instante).
    const other = submit(runId, match.teamA.players[1]!, wrong);
    expect(other.result).toBe('REJECTED_COOLDOWN');
  });

  it('limita a 3 tentativas por equipe/rodada', () => {
    const { runId } = match.teamA;
    const truth = truthOf(runId);
    const wrong = {
      patientZeroAssetId: wrongPatientZero(runId, truth.patientZeroAssetId),
      vector: wrongVector(truth.vector),
    };

    for (let i = 0; i < MAX_DIAGNOSIS_ATTEMPTS; i += 1) {
      const r = submit(runId, match.teamA.players[0]!, wrong);
      expect(r.result, `tentativa ${i + 1}`).toBe('DIAGNOSIS_INCORRECT');
      // Avanca para DEPOIS do cooldown da tentativa efetivamente registrada.
      h.setGameTime(match.matchId, lastAttemptGameMs(runId) + DIAGNOSIS_COOLDOWN_MS + 1_000);
    }

    // 4a tentativa: bloqueada pelo limite, mesmo fora do cooldown.
    const blocked = submit(runId, match.teamA.players[0]!, wrong);
    expect(blocked.result).toBe('REJECTED_ATTEMPT_LIMIT');
    expect(blocked.accepted).toBe(false);
  });

  it('esgotado o limite, nem um diagnostico correto pontua', () => {
    const { runId } = match.teamA;
    const truth = truthOf(runId);
    const wrong = {
      patientZeroAssetId: wrongPatientZero(runId, truth.patientZeroAssetId),
      vector: wrongVector(truth.vector),
    };

    for (let i = 0; i < MAX_DIAGNOSIS_ATTEMPTS; i += 1) {
      submit(runId, match.teamA.players[0]!, wrong);
      h.setGameTime(match.matchId, lastAttemptGameMs(runId) + DIAGNOSIS_COOLDOWN_MS + 1_000);
    }

    const late = submit(runId, match.teamA.players[0]!, truth);
    expect(late.result).toBe('REJECTED_ATTEMPT_LIMIT');
    expect(late.pointsAwarded).toBe(0);
    expect(h.snapshots.buildSnapshot(runId).score).toBe(0);
  });

  it('um acerto nao consome as tentativas restantes de forma punitiva', () => {
    const { runId } = match.teamA;
    const truth = truthOf(runId);
    const attempts = new InvestigationQueryService(h.handle);

    submit(runId, match.teamA.players[0]!, truth);
    const view = attempts.view(runId);
    expect(view.attemptsUsed).toBe(1);
    expect(view.solved).toBe(true);
  });
});

describe('validacao de entrada do diagnostico (FR-048, FR-049)', () => {
  it('aceita o diagnostico SEM nenhuma evidencia vinculada (evidencias sao opcionais)', () => {
    const { runId } = match.teamA;
    const truth = truthOf(runId);
    const result = submit(runId, match.teamA.players[0]!, { ...truth, evidenceIds: [] });
    expect(result.result).toBe('DIAGNOSIS_CORRECT');
  });

  it('aceita o diagnostico com evidencias de uma UNICA fonte', () => {
    const { runId } = match.teamA;
    const truth = truthOf(runId);
    const sameSource = h.handle.db
      .prepare('SELECT id FROM simulated_logs WHERE run_id = ? AND source = ? LIMIT 2')
      .all(runId, 'ENDPOINT') as { id: string }[];
    expect(sameSource.length).toBe(2);
    const result = submit(runId, match.teamA.players[0]!, {
      ...truth,
      evidenceIds: sameSource.map((r) => r.id),
    });
    expect(result.result).toBe('DIAGNOSIS_CORRECT');
  });

  it('rejeita evidencia que nao pertence a rodada (FR-049)', () => {
    const truth = truthOf(match.teamA.runId);
    // Evidencia da equipe B nao vale para a equipe A.
    const foreign = h.handle.db
      .prepare('SELECT id FROM simulated_logs WHERE run_id = ? GROUP BY source LIMIT 2')
      .all(match.teamB.runId) as { id: string }[];
    expect(() =>
      submit(match.teamA.runId, match.teamA.players[0]!, {
        ...truth,
        evidenceIds: foreign.map((r) => r.id),
      }),
    ).toThrowError(/evidencia/i);
  });

  it('rejeita paciente zero que nao e um PC de negocio da rodada', () => {
    const { runId } = match.teamA;
    const truth = truthOf(runId);
    const erp = h.handle.db
      .prepare(`SELECT id FROM assets WHERE run_id = ? AND role = 'ERP'`)
      .get(runId) as { id: string };
    expect(() =>
      submit(runId, match.teamA.players[0]!, { ...truth, patientZeroAssetId: erp.id }),
    ).toThrowError(/paciente zero/i);
  });

  it('rejeita justificativa acima de 1000 caracteres (FR-048)', () => {
    const { runId } = match.teamA;
    const truth = truthOf(runId);
    expect(() =>
      submit(runId, match.teamA.players[0]!, { ...truth, justification: 'x'.repeat(1001) }),
    ).toThrowError(/justificativa/i);
  });
});

describe('rascunho compartilhado de investigacao (T073, FR-044)', () => {
  it('salva o rascunho e incrementa a revisao', () => {
    const { runId } = match.teamA;
    const query = new InvestigationQueryService(h.handle);

    const first = h.dispatcher.dispatch(
      {
        commandId: randomUUID(),
        type: 'SAVE_INVESTIGATION_DRAFT',
        payload: { draft: { suspectAssetId: 'asset-x', notes: 'primeira hipotese' } },
      },
      { runId, matchId: match.matchId, actorId: match.teamA.players[0]! },
    );
    expect(first.result).toBe('DRAFT_SAVED');

    const afterFirst = query.view(runId);
    expect(afterFirst.revision).toBe(1);

    h.dispatcher.dispatch(
      {
        commandId: randomUUID(),
        type: 'SAVE_INVESTIGATION_DRAFT',
        payload: { draft: { suspectAssetId: 'asset-y', notes: 'revisao do colega' } },
      },
      { runId, matchId: match.matchId, actorId: match.teamA.players[1]! },
    );

    const afterSecond = query.view(runId);
    expect(afterSecond.revision).toBe(2);
    // Rascunho COMPARTILHADO: o ultimo salvamento da equipe e o vigente.
    expect((afterSecond.draft as { suspectAssetId: string }).suspectAssetId).toBe('asset-y');
  });

  it('o rascunho e isolado por equipe', () => {
    h.dispatcher.dispatch(
      {
        commandId: randomUUID(),
        type: 'SAVE_INVESTIGATION_DRAFT',
        payload: { draft: { notes: 'apenas da equipe A' } },
      },
      { runId: match.teamA.runId, matchId: match.matchId, actorId: match.teamA.players[0]! },
    );

    const query = new InvestigationQueryService(h.handle);
    expect(query.view(match.teamB.runId).revision).toBe(0);
    expect(query.view(match.teamB.runId).draft).toEqual({});
  });

  it('publica INVESTIGATION_UPDATED com apenas a revisao', () => {
    const payloads: unknown[] = [];
    h.publisher.subscribe(match.teamA.runId, (e) => {
      if (e.type === 'INVESTIGATION_UPDATED') payloads.push(e.payload);
    });

    h.dispatcher.dispatch(
      {
        commandId: randomUUID(),
        type: 'SAVE_INVESTIGATION_DRAFT',
        payload: { draft: { notes: 'hipotese' } },
      },
      { runId: match.teamA.runId, matchId: match.matchId, actorId: match.teamA.players[0]! },
    );

    expect(payloads).toEqual([{ revision: 1 }]);
  });
});

describe('consulta de logs do SIEM (T072, FR-042, FR-043, FR-044)', () => {
  it('a rodada tem entre 250 e 400 eventos e a primeira pagina traz 50 linhas', () => {
    const { runId } = match.teamA;
    const siem = new SiemQueryService(h.handle);
    const page = siem.query(runId, {}, 0);
    expect(page.total).toBeGreaterThanOrEqual(250);
    expect(page.total).toBeLessThanOrEqual(400);
    expect(page.rows.length).toBe(50);
    expect(page.pageSize).toBe(50);
  });

  it('os eventos sao ordenados temporalmente', () => {
    const siem = new SiemQueryService(h.handle);
    const page = siem.query(match.teamA.runId, {}, 0);
    const times = page.rows.map((r) => r.timestampUtc);
    expect([...times].sort()).toEqual(times);
  });

  it('nunca entrega eventos de outra equipe', () => {
    const siem = new SiemQueryService(h.handle);
    const idsA = new Set(siem.query(match.teamA.runId, {}, 0).rows.map((r) => r.logId));
    const idsB = new Set(siem.query(match.teamB.runId, {}, 0).rows.map((r) => r.logId));
    for (const id of idsB) expect(idsA.has(id)).toBe(false);
  });

  it('filtra por fonte, host e texto', () => {
    const { runId } = match.teamA;
    const siem = new SiemQueryService(h.handle);

    const bySource = siem.query(runId, { source: 'MAIL' }, 0);
    expect(bySource.rows.length).toBeGreaterThan(0);
    for (const row of bySource.rows) expect(row.source).toBe('MAIL');

    const host = h.snapshots.buildSnapshot(runId).assets[0]!;
    const byHost = siem.query(runId, { assetId: host.assetId }, 0);
    for (const row of byHost.rows) expect(row.hostname).toBe(host.hostname);

    // Busca textual parametrizada (LIKE com escape), nunca SQL livre.
    const byText = siem.query(runId, { text: 'rafua' }, 0);
    expect(byText.total).toBeGreaterThan(0);
    for (const row of byText.rows) {
      expect(JSON.stringify(row).toLowerCase()).toContain('rafua');
    }
  });

  it('a busca textual trata curingas como literais', () => {
    const siem = new SiemQueryService(h.handle);
    // '%' nao pode funcionar como curinga: senao viraria consulta arbitraria.
    const wildcard = siem.query(match.teamA.runId, { text: '%' }, 0);
    expect(wildcard.total).toBe(0);
  });

  it('nao entrega eventos ainda indisponiveis no tempo de jogo (FR-043)', () => {
    const { runId } = match.teamA;
    h.setGameTime(match.matchId, 0);
    const siem = new SiemQueryService(h.handle);
    const atZero = siem.query(runId, {}, 0, 0).total;
    const late = siem.query(runId, {}, 0, 10 * 60_000).total;
    // A janela cresce com o tempo de jogo, nunca diminui.
    expect(late).toBeGreaterThanOrEqual(atZero);
  });

  it('as pistas essenciais continuam acessiveis apos o host ser criptografado (FR-043)', () => {
    const { runId } = match.teamA;
    const siem = new SiemQueryService(h.handle);
    const before = siem.query(runId, { text: 'rafua' }, 0).total;

    // Deixa a rodada avancar ate perder hosts por falta de contencao.
    advanceTo(h, match, 120_000);

    const after = siem.query(runId, { text: 'rafua' }, 0).total;
    expect(after).toBeGreaterThanOrEqual(before);
  });

  it('o DTO de log nao carrega campo de gabarito', () => {
    const siem = new SiemQueryService(h.handle);
    const page = siem.query(match.teamA.runId, {}, 0);
    for (const row of page.rows) {
      const keys = Object.keys(row);
      for (const forbidden of ['chainLink', 'chain_link', 'isEssential', 'vector', 'truth']) {
        expect(keys).not.toContain(forbidden);
      }
    }
  });
});
