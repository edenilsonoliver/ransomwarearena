/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * Sondas dirigidas: cada uma testa UMA hipotese concreta sobre uma quebra de
 * logica e registra `confirmed` ou `not-reproduced` com a evidencia.
 */
import { advanceTime } from '../../apps/api/src/engine/engine.js';
import { RunRepository } from '../../apps/api/src/modules/matches/run-repository.js';
import { flushIo } from './client.js';
import type { Findings } from './findings.js';
import type { World } from './world.js';

const seedsOf = (w: World): string => `${w.seeds.A}|${w.seeds.B}`;

export function reportProbe(
  findings: Findings,
  w: World,
  scenario: string,
  p: {
    id: string;
    title: string;
    confirmed: boolean;
    detail: string;
    kind?: 'defect' | 'design';
    severity?: 'critica' | 'alta' | 'media' | 'baixa' | 'info';
    evidence?: any;
    /** O comportamento existe, mas foi MANTIDO por decisao do produto: registra, nao reporta. */
    accepted?: boolean;
  },
): void {
  findings.probe({
    id: p.id,
    title: p.title,
    status: p.accepted ? 'accepted' : p.confirmed ? 'confirmed' : 'not-reproduced',
    scenario,
    detail: p.detail,
  });
  if (p.confirmed && !p.accepted) {
    findings.violation({
      id: `PROBE:${p.id}`,
      kind: p.kind ?? 'defect',
      severity: p.severity ?? 'alta',
      title: `[${p.id}] ${p.title}`,
      detail: p.detail,
      scenario,
      seed: seedsOf(w),
      atGameMs: w.gameTime(),
      evidence: p.evidence,
    });
  }
}

/**
 * P-REV: um ataque suprimido (host ja protegido) incrementa a revisao do ativo
 * so em memoria. A UI envia `expectedAssetRevision` com o valor do snapshot; se
 * o motor usar outro numero, o primeiro comando apos o ataque falha como "stale".
 *
 * Deve ser chamada logo apos `world.start()`, antes de qualquer outro passo.
 */
export async function probeSuppressedAttackRevision(
  w: World,
  findings: Findings,
  scenario: string,
): Promise<void> {
  const team = w.teams.B;
  const b1 = team.players[0]!;
  await b1.openWs(team.runId, 0);
  const truth = w.truth(team.runId);
  const target = truth.targetOrder[1]!; // 2o alvo: ataque planejado em 120 s
  const cadence = new RunRepository(w.handle).cadenceForMatch(w.matchId);
  const attackAt = cadence.firstAlertMs + cadence.alertIntervalMs;

  // 1) Protege o alvo ANTES do ataque, como um time que ja conhece o marcador.
  w.setWall(w.startedAtWall + 10_000);
  w.tick();
  const protect = await b1.call('POST', `/api/runs/${team.runId}/commands`, {
    commandId: `probe-protect-${Date.now()}`,
    type: 'CREATE_FILE',
    assetId: target,
    payload: { name: truth.marker },
  });

  // 2) O tempo anda como no servidor real: o scheduler (tick a cada 200 ms)
  // processa cada prazo ISOLADAMENTE. Pular direto ao ataque deixaria outros
  // eventos vencerem no mesmo tick e persistirem o estado "de carona".
  // (Reconsulta a fila a cada tick: processar um alerta cria o seu prazo de
  // criptografia, que tambem precisa ser processado isoladamente.)
  for (let guard = 0; guard < 50; guard += 1) {
    const next = w.handle.db
      .prepare(
        `SELECT MIN(due_game_ms) AS due FROM scheduled_events
          WHERE run_id = ? AND status = 'PENDING' AND due_game_ms <= ?`,
      )
      .get(team.runId, attackAt) as { due: number | null };
    if (next.due === null) break;
    w.setWall(Math.max(Date.now(), w.startedAtWall + next.due));
    w.tick();
    // O prazo processado sem efeito persistido continua PENDING: avanca o tempo
    // para nao repetir o mesmo instante para sempre.
    const still = w.handle.db
      .prepare(
        `SELECT COUNT(*) AS c FROM scheduled_events
          WHERE run_id = ? AND status = 'PENDING' AND due_game_ms = ?`,
      )
      .get(team.runId, next.due) as { c: number };
    if (still.c > 0) {
      w.setWall(Date.now() + 1);
      if (next.due >= attackAt) break;
      // Eventos sem efeito persistido nao bloqueiam os proximos prazos.
      const later = w.handle.db
        .prepare(
          `SELECT MIN(due_game_ms) AS due FROM scheduled_events
            WHERE run_id = ? AND status = 'PENDING' AND due_game_ms > ? AND due_game_ms <= ?`,
        )
        .get(team.runId, next.due, attackAt) as { due: number | null };
      if (later.due === null) break;
      w.setWall(Math.max(Date.now(), w.startedAtWall + later.due));
      w.tick();
    }
  }
  // O ataque suprimido ja foi processado no tick do seu prazo; agora o jogador age.
  w.setWall(Date.now() + 1_000);
  w.tick();
  await flushIo();

  const dbRevision = (
    w.handle.db.prepare('SELECT revision FROM assets WHERE id = ?').get(target) as {
      revision: number;
    }
  ).revision;
  const repo = new RunRepository(w.handle);
  const state = repo.loadState(team.runId);
  const engineRevision = advanceTime(state, w.gameTime()).state.assets.find(
    (a) => a.assetId === target,
  )!.revision;

  // 3) O jogador age com a revisao que a UI lhe mostrou (a do snapshot).
  const snap = await b1.call('GET', `/api/runs/${team.runId}/snapshot`);
  const seen = (snap.json.assets as any[]).find((a) => a.assetId === target);
  const res = await b1.call('POST', `/api/runs/${team.runId}/commands`, {
    commandId: `probe-rev-${Date.now()}`,
    type: 'CREATE_FILE',
    assetId: target,
    expectedAssetRevision: seen.revision,
    payload: { name: 'anotacoes' },
  });

  const stale = res.json?.result === 'REJECTED_STALE_REVISION';
  reportProbe(findings, w, scenario, {
    id: 'P-REV',
    title:
      'Comando com a revisao exibida pelo snapshot e recusado como "stale" depois de um ataque suprimido',
    confirmed: stale || dbRevision !== engineRevision,
    detail:
      `protecao=${protect.json?.result}; revisao no banco/snapshot=${seen.revision}, ` +
      `revisao que o motor usa=${engineRevision}; CREATE_FILE com expectedAssetRevision=${seen.revision} -> ${res.json?.result}. ` +
      'Causa: advanceRun nao persiste quando so ha mudanca de revisao/status (command-dispatcher.ts:313). ' +
      'Efeito: o primeiro comando da UI (que envia expectedAssetRevision) num host protegido antes do ataque e recusado com "O estado deste host mudou"; o segundo funciona.',
    severity: 'media',
    evidence: { dbRevision, engineRevision, receipt: res.json },
  });
  b1.closeWs();
}

/**
 * K12: o sorteio da duracao da contencao deveria depender so da SEED. Como usa o
 * `assetId` (UUID aleatorio por partida), a mesma seed nao reproduz os tempos.
 * Prova direta no motor puro: dois estados identicos exceto pelos ids dos ativos.
 */
export async function probeTtlReproducibility(
  w: World,
  findings: Findings,
  scenario: string,
): Promise<void> {
  const { applyCommand, advanceTime } = await import('../../apps/api/src/engine/engine.js');
  const { buildState, CTX } = await import('../unit/engine/fixtures.js');

  const draw = (rename: (s: string) => string): number => {
    const base = JSON.parse(rename(JSON.stringify(buildState({ cadence: { reattackDelayMs: 20_000 } }))));
    const alerted = advanceTime(base, 45_000).state;
    const target = alerted.assets.find((a: any) => a.condition === 'ALERT')!;
    const out = applyCommand(
      alerted,
      { type: 'DISABLE_NIC', assetId: target.assetId },
      46_000,
      CTX,
    );
    const expire = out.state.scheduled.find((e: any) => e.kind === 'CONTAINMENT_EXPIRE')!;
    return expire.dueGameMs - 46_000;
  };

  const a = draw((s) => s);
  const b = draw((s) => s.replaceAll('asset-', 'outro-'));
  reportProbe(findings, w, scenario, {
    id: 'K12',
    title:
      'A duracao sorteada da contencao nao e reproduzivel pela seed da rodada (depende do UUID aleatorio do ativo)',
    confirmed: a !== b,
    severity: 'media',
    detail:
      `Mesma seed, mesmo ativo logico, ids diferentes: TTL ${a} ms vs ${b} ms. ` +
      'rollContainmentTtl (engine.ts) deriva a semente de `${scenarioSeed}:containment-ttl:${assetId}:${ciclo}`; ' +
      'usar inventoryCode no lugar de assetId tornaria a partida reproduzivel para QA/depuracao.',
  });
}
