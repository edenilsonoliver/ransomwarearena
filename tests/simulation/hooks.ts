/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * Ganchos de cenario: eventos que "acontecem com a partida" fora do controle dos
 * jogadores — o facilitador pausa, o servidor reinicia, um socket cai — e as
 * sondas que dependem do instante em que ocorrem.
 */
import { flushIo } from './client.js';
import { reportProbe } from './probes.js';
import type { Hook, Sim } from './sim.js';
import type { Bot } from './bots.js';

const botOf = (sim: Sim, label: string): Bot => sim.bots.find((b) => b.label === label)!;

function openAlert(sim: Sim, minLeftMs: number, maxLeftMs: number): any | undefined {
  const gt = sim.world.gameTime();
  return sim.world.handle.db
    .prepare(
      `SELECT a.id, a.run_id, a.alert_deadline_ms AS deadline, a.inventory_code AS code
         FROM assets a JOIN match_teams m ON m.id = a.run_id
        WHERE m.match_id = ? AND a.condition = 'ALERT'
          AND a.alert_deadline_ms - ? BETWEEN ? AND ? LIMIT 1`,
    )
    .get(sim.world.matchId, gt, minLeftMs, maxLeftMs);
}

// ---------------------------------------------------------------------------
// Sondas logo no inicio: o que um jogador enxerga sem investigar nada
// ---------------------------------------------------------------------------

export function earlyVisibilityProbes(): Hook {
  return {
    name: 'visibilidade inicial (K8/K9)',
    atWall: 0, // ajustado pelo cenario
    run: async (sim) => {
      const w = sim.world;
      const a1 = botOf(sim, 'A1');
      const snap = await a1.client.call('GET', `/api/runs/${a1.runId}/snapshot`);
      const snapAssets = snap.json.assets as any[];
      const exposesField = snapAssets.some((a) => 'protected' in a);
      const truth = w.truth(a1.runId);

      // K8: o snapshot nao pode dizer quais ativos estao protegidos — isso entregaria o
      // paciente zero no instante 0 e confirmaria cada chute de nome de arquivo.
      reportProbe(sim.findings, w, sim.scenario, {
        id: 'K8',
        title:
          'O snapshot expoe quais ativos estao protegidos (campo `protected`): entrega o paciente zero no instante 0 e confirma cada chute de nome de arquivo',
        confirmed: exposesField,
        kind: 'design',
        severity: 'media',
        detail: `Campo "protected" ${exposesField ? 'PRESENTE' : 'ausente'} nos ${snapAssets.length} ativos do snapshot.`,
      });

      // K8b: a listagem de arquivos do host SEGUE mostrando o arquivo semente do paciente
      // zero — decisao do produto: o jogador descobre inspecionando o computador.
      const files = await a1.client.call(
        'GET',
        `/api/runs/${a1.runId}/assets/${truth.patientZeroAssetId}/files`,
      );
      const names: string[] = (files.json?.files ?? []).map((f: any) => String(f.displayName));
      const showsMarker = names.some((n) => n.toLowerCase() === truth.marker.toLowerCase());
      reportProbe(sim.findings, w, sim.scenario, {
        id: 'K8b',
        title: 'A listagem de arquivos do host do paciente zero mostra o arquivo marcador',
        confirmed: showsMarker,
        accepted: true,
        kind: 'design',
        detail: `Arquivos visiveis no host do paciente zero: ${JSON.stringify(names)}. Mantido por decisao do produto.`,
      });

      // K13: o plano de ataques agrupa os PCs em ondas de ate 3 ativos, com milissegundos
      // de diferenca dentro da onda, e cobre os 9 PCs vulneraveis exatamente uma vez.
      for (const team of [w.teams.A, w.teams.B]) {
        const cadenceCfg = JSON.parse(
          (w.handle.db.prepare('SELECT config_json FROM matches WHERE id = ?').get(w.matchId) as any)
            .config_json,
        );
        const maxWave: number = cadenceCfg.maxAttackWaveSize ?? 1;
        const planned = (
          w.handle.db
            .prepare(
              "SELECT due_game_ms AS due, asset_id AS asset FROM scheduled_events WHERE run_id = ? AND kind = 'ALERT_START' ORDER BY due_game_ms",
            )
            .all(team.runId) as { due: number; asset: string }[]
        );
        const waves: number[] = [];
        const problems: string[] = [];
        planned.forEach((p, i) => {
          const delta = i === 0 ? Infinity : p.due - planned[i - 1]!.due;
          if (delta < 1_000) {
            waves[waves.length - 1] = (waves[waves.length - 1] ?? 0) + 1;
            if (delta < 10 || delta > 250) problems.push(`diferenca ${delta} ms fora de 10..250`);
          } else {
            waves.push(1);
          }
        });
        if (planned.length !== 9) problems.push(`${planned.length} ataques planejados (esperado 9)`);
        if (new Set(planned.map((p) => p.asset)).size !== 9) problems.push('PC atacado mais de uma vez');
        if (waves.some((n) => n > maxWave)) problems.push(`onda maior que ${maxWave}: ${waves.join('-')}`);
        if ((planned[0]?.due ?? 0) !== (cadenceCfg.firstAlertMs ?? 45_000)) problems.push('1a onda fora do horario');
        sim.findings.checked('WAVE_PLAN_VALID');
        sim.findings.stat(`ondas sorteadas (${sim.scenario})`, `equipe ${team.key}: ${waves.join('-')}`);
        if (problems.length > 0) {
          sim.findings.violation({
            id: `WAVE_PLAN_INVALID:${team.key}`,
            kind: 'defect',
            severity: 'alta',
            title: '[WAVE_PLAN_VALID] Plano de ataques em ondas invalido',
            detail: problems.join('; '),
            scenario: sim.scenario,
            seed: `${w.seeds.A}|${w.seeds.B}`,
            atGameMs: 0,
          });
        }
      }

      // K9: a ordem e o horario dos ataques iniciais estao nos logs desde o inicio?
      const rows: any[] = [];
      for (let page = 1; page <= 3; page += 1) {
        const res = await a1.client.call(
          'GET',
          `/api/runs/${a1.runId}/logs?eventType=MASS_FILE_RENAME&page=${page}`,
        );
        rows.push(...(res.json?.rows ?? []));
        if (!res.json?.hasMore) break;
      }
      const epoch = Date.parse('2026-03-16T11:00:00Z');
      const cadence = JSON.parse(
        (w.handle.db.prepare('SELECT config_json FROM matches WHERE id = ?').get(w.matchId) as any)
          .config_json,
      );
      const first = cadence.firstAlertMs ?? 45_000;
      const gap = cadence.alertIntervalMs ?? 75_000;
      const predicted = new Map<string, number>(
        truth.targetOrder.map((id, i) => [id, first + i * gap]),
      );
      const matches = rows.filter((r) => {
        const offset = Date.parse(r.timestampUtc) - epoch;
        return predicted.get(r.assetId) === offset;
      });
      reportProbe(sim.findings, w, sim.scenario, {
        id: 'K9',
        title:
          'Os logs MASS_FILE_RENAME, visiveis desde t=0, revelam a ordem e o horario exatos dos proximos ataques',
        confirmed: rows.length >= 9 && matches.length === rows.length,
        kind: 'design',
        severity: 'media',
        detail: `${rows.length} linha(s) MASS_FILE_RENAME visiveis no instante 0; ${matches.length} coincidem com a fila de ataques planejada (offset do timestamp = firstAlertMs + posicao*alertIntervalMs).`,
      });
    },
  };
}

// ---------------------------------------------------------------------------
// Pausa no meio de um alerta
// ---------------------------------------------------------------------------

export function pauseMidAlertHook(pauseMs = 20_000): Hook {
  return {
    name: 'pausa no meio de um alerta',
    when: (sim) =>
      sim.world.gameTime() >= 150_000 &&
      sim.world.matchStatus() === 'RUNNING' &&
      !!openAlert(sim, 4_000, 11_000),
    run: async (sim) => {
      const w = sim.world;
      const alert = openAlert(sim, 4_000, 11_000)!;
      const gt0 = w.gameTime();
      const framesBefore = sim.bots.map((b) => b.client.frames.length);
      const sequenceBefore = new Map<string, number>(
        [w.teams.A.runId, w.teams.B.runId].map((id) => [
          id,
          (w.handle.db.prepare('SELECT last_sequence AS s FROM match_teams WHERE id = ?').get(id) as any).s,
        ]),
      );

      // K3 (nao destrutivo): um facilitador que NAO e da partida tenta retomar.
      // Com a partida RUNNING, o lifecycle responde 409 INVALID_TRANSITION se a
      // checagem de papel passou; 403 se a atribuicao fosse verificada.
      const outsider = await w.outsiderFacilitator.call('POST', `/api/matches/${w.matchId}/resume`, {});
      const outsiderDetail = await w.outsiderFacilitator.call('GET', `/api/matches/${w.matchId}`);
      const outsiderMonitor = await w.outsiderFacilitator.call('GET', `/api/admin/matches/${w.matchId}/monitor`);
      const outsiderTruth = await w.outsiderFacilitator.call(
        'GET',
        `/api/admin/runs/${w.teams.A.runId}/scenario-truth`,
      );
      reportProbe(sim.findings, w, sim.scenario, {
        id: 'K3',
        title:
          'Facilitador nao atribuido a partida consegue operar o ciclo de vida (pausar/retomar/cancelar) e ler os detalhes dela',
        confirmed: outsider.status !== 403 || outsiderDetail.status === 200,
        severity: 'alta',
        detail:
          `facilitador externo: POST resume -> HTTP ${outsider.status} (${outsider.json?.code ?? 'ok'}); ` +
          `GET /matches/:id -> HTTP ${outsiderDetail.status}; monitor -> HTTP ${outsiderMonitor.status}; ` +
          `scenario-truth -> HTTP ${outsiderTruth.status} (as duas ultimas SAO protegidas por atribuicao).`,
        evidence: { resume: outsider.json, monitor: outsiderMonitor.status, truth: outsiderTruth.status },
      });

      // A pausa propriamente dita.
      const paused = await w.facilitator.call('POST', `/api/matches/${w.matchId}/pause`, {});
      sim.findings.checked('LIFECYCLE_PAUSE_OK');
      if (paused.status !== 200 || paused.json?.gameTimeMs !== gt0) {
        sim.findings.violation({
          id: 'LIFECYCLE_PAUSE_RESPONSE',
          kind: 'defect',
          severity: 'alta',
          title: 'Pausa devolveu tempo de jogo diferente do relogio no instante da pausa',
          detail: `HTTP ${paused.status}: ${paused.body} (esperado gameTimeMs=${gt0})`,
          scenario: sim.scenario,
          seed: `${w.seeds.A}|${w.seeds.B}`,
          atGameMs: gt0,
        });
      }
      const again = await w.facilitator.call('POST', `/api/matches/${w.matchId}/pause`, {});
      sim.findings.checked('LIFECYCLE_DOUBLE_PAUSE_409');
      if (again.status !== 409) {
        sim.findings.violation({
          id: 'LIFECYCLE_DOUBLE_PAUSE',
          kind: 'defect',
          severity: 'media',
          title: 'Pausar uma partida ja pausada nao devolveu 409',
          detail: `HTTP ${again.status}`,
          scenario: sim.scenario,
          seed: `${w.seeds.A}|${w.seeds.B}`,
          atGameMs: gt0,
        });
      }
      w.tick();
      await sim.deliver();

      sim.hooks.push({
        name: 'retomar apos pausa',
        atWall: w.now() + pauseMs,
        run: async (s) => {
          const ww = s.world;
          await flushIo();
          const gtAtResume = ww.gameTime();
          const deadlineNow = (
            ww.handle.db
              .prepare('SELECT alert_deadline_ms AS d, condition FROM assets WHERE id = ?')
              .get(alert.id) as any
          );
          s.findings.checked('PAUSE_FREEZES_GAME_TIME');
          if (gtAtResume !== gt0) {
            s.findings.violation({
              id: 'PAUSE_GAME_TIME_MOVED',
              kind: 'defect',
              severity: 'critica',
              title: 'O tempo de jogo andou durante a pausa',
              detail: `${gt0} -> ${gtAtResume}`,
              scenario: s.scenario,
              seed: `${ww.seeds.A}|${ww.seeds.B}`,
              atGameMs: gtAtResume,
            });
          }
          s.findings.checked('PAUSE_PRESERVES_DEADLINE');
          if (deadlineNow.d !== alert.deadline || deadlineNow.condition !== 'ALERT') {
            s.findings.violation({
              id: 'PAUSE_DEADLINE_CHANGED',
              kind: 'defect',
              severity: 'critica',
              title: 'O alerta mudou de prazo ou de estado durante a pausa',
              detail: `prazo ${alert.deadline} -> ${deadlineNow.d}, condicao ${deadlineNow.condition}`,
              scenario: s.scenario,
              seed: `${ww.seeds.A}|${ww.seeds.B}`,
              atGameMs: gtAtResume,
            });
          }

          // K7: pausa e silenciosa no WebSocket? (nenhum quadro novo, nem MATCH_PAUSED)
          const newFrames = s.bots.flatMap((b, i) =>
            b.client.frames.slice(framesBefore[i]).map((f) => f.data?.type ?? f.data?.error ?? 'quadro'),
          );
          const sequenceNow = new Map<string, number>(
            [ww.teams.A.runId, ww.teams.B.runId].map((id) => [
              id,
              (ww.handle.db.prepare('SELECT last_sequence AS s FROM match_teams WHERE id = ?').get(id) as any).s,
            ]),
          );
          // Cada jogador de uma rodada ATIVA, com o socket aberto, deve ter recebido o aviso.
          const runActive = (runId: string): boolean =>
            (ww.handle.db.prepare('SELECT status FROM match_teams WHERE id = ?').get(runId) as any)
              .status === 'ACTIVE';
          const listeners = s.bots.filter((b) => b.client.wsOpen && runActive(b.runId));
          const missingPause = listeners.filter(
            (b) =>
              !b.client.events.some(
                (e) => e.type === 'MATCH_PAUSED' && e.gameTimeMs === gt0,
              ),
          );
          for (let i = 0; i < listeners.length; i += 1) s.findings.checked('PAUSE_EVENT_DELIVERED');
          reportProbe(s.findings, ww, s.scenario, {
            id: 'K7',
            title:
              'Pausa nao gera evento por WebSocket: o HUD segue contando e so descobre a pausa ao reler o snapshot',
            confirmed: missingPause.length > 0,
            kind: 'design',
            severity: 'media',
            detail:
              `${listeners.length - missingPause.length}/${listeners.length} sockets de rodadas ativas receberam MATCH_PAUSED (gameTimeMs=${gt0}); ` +
              `quadros novos durante a pausa: ${JSON.stringify([...new Set(newFrames)])}. Sem o evento, CLOCK_SYNC so seria enviado na assinatura.`,
          });
          void sequenceNow;
          void sequenceBefore;

          const resumed = await ww.facilitator.call('POST', `/api/matches/${ww.matchId}/resume`, {});
          s.findings.checked('LIFECYCLE_RESUME_OK');
          if (resumed.status !== 200) {
            s.findings.violation({
              id: 'LIFECYCLE_RESUME',
              kind: 'defect',
              severity: 'alta',
              title: 'Retomar a partida falhou',
              detail: `HTTP ${resumed.status}: ${resumed.body}`,
              scenario: s.scenario,
              seed: `${ww.seeds.A}|${ww.seeds.B}`,
              atGameMs: gtAtResume,
            });
          }
          ww.tick();
          await s.deliver();

          const stillActive = s.bots.filter(
            (b) =>
              b.client.wsOpen &&
              (ww.handle.db.prepare('SELECT status FROM match_teams WHERE id = ?').get(b.runId) as any)
                .status === 'ACTIVE',
          );
          for (const b of stillActive) {
            s.findings.checked('RESUME_EVENT_DELIVERED');
            if (!b.client.events.some((e) => e.type === 'MATCH_RESUMED')) {
              s.findings.violation({
                id: `RESUME_EVENT_MISSING:${b.label}`,
                kind: 'defect',
                severity: 'media',
                title: 'MATCH_RESUMED nao chegou a um jogador conectado',
                detail: `${b.label}`,
                scenario: s.scenario,
                seed: `${ww.seeds.A}|${ww.seeds.B}`,
                atGameMs: ww.gameTime(),
              });
            }
          }
        },
      });
    },
  };
}

// ---------------------------------------------------------------------------
// Reinicio do servidor no meio da partida
// ---------------------------------------------------------------------------

export function serverRestartHook(atGameMs = 540_000, downtimeMs = 30_000): Hook {
  return {
    name: 'reinicio do servidor',
    when: (sim) =>
      sim.world.gameTime() >= atGameMs &&
      sim.world.matchStatus() === 'RUNNING' &&
      !sim.runsTerminal(),
    run: async (sim) => {
      const w = sim.world;
      const db = () => w.handle.db;
      const snapshotOf = () => ({
        gt: w.gameTime(),
        pending: (db().prepare("SELECT COUNT(*) AS c FROM scheduled_events WHERE status = 'PENDING'").get() as any).c,
        scores: db().prepare('SELECT id, score FROM match_teams WHERE match_id = ? ORDER BY id').all(w.matchId),
        assets: db().prepare('SELECT id, condition, connectivity, revision, alert_deadline_ms FROM assets ORDER BY id').all(),
      });
      const before = snapshotOf();

      await w.restart();
      const after = snapshotOf();

      const checks: [string, boolean, string][] = [
        ['RESTART_MATCH_PAUSED', w.matchStatus() === 'PAUSED', `status=${w.matchStatus()} (esperado PAUSED)`],
        ['RESTART_GAME_TIME_PRESERVED', after.gt === before.gt, `${before.gt} -> ${after.gt}`],
        ['RESTART_PENDING_PRESERVED', after.pending === before.pending, `${before.pending} -> ${after.pending}`],
        ['RESTART_SCORES_PRESERVED', JSON.stringify(after.scores) === JSON.stringify(before.scores), 'placar diverge'],
        ['RESTART_ASSETS_PRESERVED', JSON.stringify(after.assets) === JSON.stringify(before.assets), 'ativos divergem'],
      ];
      for (const [code, ok, detail] of checks) {
        sim.findings.checked(code);
        if (!ok) {
          sim.findings.violation({
            id: code,
            kind: 'defect',
            severity: 'critica',
            title: `[${code}] Estado nao preservado no reinicio do servidor`,
            detail,
            scenario: sim.scenario,
            seed: `${w.seeds.A}|${w.seeds.B}`,
            atGameMs: after.gt,
          });
        }
      }

      // As sessoes dos jogadores sobrevivem (estao no banco) e os sockets voltam.
      for (const bot of sim.bots) {
        const res = await bot.client.call('GET', `/api/runs/${bot.runId}/snapshot`);
        sim.findings.checked('RESTART_SESSION_SURVIVES');
        if (res.status !== 200) {
          sim.findings.violation({
            id: `RESTART_SESSION_LOST:${bot.label}`,
            kind: 'defect',
            severity: 'alta',
            title: 'Sessao do jogador nao sobreviveu ao reinicio do servidor',
            detail: `${bot.label}: HTTP ${res.status}`,
            scenario: sim.scenario,
            seed: `${w.seeds.A}|${w.seeds.B}`,
            atGameMs: after.gt,
          });
        } else if (res.json.matchStatus !== 'PAUSED') {
          sim.findings.violation({
            id: 'RESTART_SNAPSHOT_STATUS',
            kind: 'defect',
            severity: 'media',
            title: 'Snapshot apos o reinicio nao mostra matchStatus=PAUSED',
            detail: res.json.matchStatus,
            scenario: sim.scenario,
            seed: `${w.seeds.A}|${w.seeds.B}`,
            atGameMs: after.gt,
          });
        }
        await bot.reconnect();
      }
      await sim.deliver();

      sim.hooks.push({
        name: 'retomar apos reinicio',
        atWall: w.now() + downtimeMs,
        run: async (s) => {
          const ww = s.world;
          const gtBefore = ww.gameTime();
          const resumed = await ww.facilitator.call('POST', `/api/matches/${ww.matchId}/resume`, {});
          s.findings.checked('RESTART_RESUME_OK');
          if (resumed.status !== 200) {
            s.findings.violation({
              id: 'RESTART_RESUME_FAILED',
              kind: 'defect',
              severity: 'alta',
              title: 'Facilitador nao conseguiu retomar a partida apos o reinicio',
              detail: `HTTP ${resumed.status}: ${resumed.body}`,
              scenario: s.scenario,
              seed: `${ww.seeds.A}|${ww.seeds.B}`,
              atGameMs: gtBefore,
            });
          }
          // O tempo parado (reinicio + pausa) nao foi descontado do jogo.
          s.findings.checked('RESTART_DOWNTIME_NOT_COUNTED');
          if (ww.gameTime() !== gtBefore) {
            s.findings.violation({
              id: 'RESTART_DOWNTIME_COUNTED',
              kind: 'defect',
              severity: 'critica',
              title: 'O tempo de indisponibilidade foi descontado do tempo de jogo',
              detail: `${gtBefore} -> ${ww.gameTime()}`,
              scenario: s.scenario,
              seed: `${ww.seeds.A}|${ww.seeds.B}`,
              atGameMs: gtBefore,
            });
          }
        },
      });
    },
  };
}

// ---------------------------------------------------------------------------
// WebSocket: queda, retorno e cursor invalido
// ---------------------------------------------------------------------------

export function websocketChurnHook(atGameMs = 300_000, offlineMs = 80_000): Hook {
  return {
    name: 'queda e retorno de WebSocket',
    when: (sim) => sim.world.gameTime() >= atGameMs && sim.world.matchStatus() === 'RUNNING',
    run: async (sim) => {
      const w = sim.world;
      const dropped = ['A1', 'B1'].map((l) => botOf(sim, l));
      for (const bot of dropped) bot.client.closeWs();

      // Cliente com cursor absurdamente antigo: o servidor manda re-snapshot.
      const stale = botOf(sim, 'A2');
      await stale.client.openWs(stale.runId, -1_000);
      sim.findings.checked('WS_STALE_CURSOR_RESNAPSHOT');
      if (!stale.client.resnapshotRequired) {
        sim.findings.violation({
          id: 'WS_NO_RESNAPSHOT',
          kind: 'defect',
          severity: 'media',
          title: 'Cursor muito antigo nao gerou resnapshot-required',
          detail: JSON.stringify(stale.client.wsErrors),
          scenario: sim.scenario,
          seed: `${w.seeds.A}|${w.seeds.B}`,
          atGameMs: w.gameTime(),
        });
      }
      // O cliente reage como a UI: relê o snapshot e reassina do inicio.
      stale.client.resnapshotRequired = false;
      await stale.client.openWs(stale.runId, 0);

      sim.hooks.push({
        name: 'retorno de WebSocket',
        atWall: w.now() + offlineMs,
        run: async (s) => {
          for (const bot of dropped) await bot.reconnect();
          await s.deliver();
        },
      });
    },
  };
}

// ---------------------------------------------------------------------------
// Portao de resultados: nunca abre antes da hora
// ---------------------------------------------------------------------------

export function resultsGateWatch(everyMs = 90_000): Hook {
  const hook: Hook = {
    name: 'vigilia do portao de resultados',
    atWall: 0, // ajustado pelo cenario
    run: async (sim) => {
      const w = sim.world;
      const anyActive = !sim.runsTerminal();
      for (const team of [w.teams.A, w.teams.B]) {
        const player = team.players[0]!;
        const res = await player.call('GET', `/api/matches/${w.matchId}/results`);
        sim.findings.checked('GATE_RESULTS');
        const expectedOpen = !anyActive;
        const open = res.status === 200;
        if (open !== expectedOpen) {
          sim.findings.violation({
            id: `GATE_RESULTS:${team.key}:${expectedOpen ? 'closed-too-long' : 'open-too-early'}`,
            kind: 'defect',
            severity: expectedOpen ? 'media' : 'critica',
            title: expectedOpen
              ? 'Resultados continuam bloqueados depois de todas as equipes terminarem'
              : 'Resultados/gabarito liberados enquanto ainda ha equipe jogando',
            detail: `equipe ${team.key}: HTTP ${res.status} (${res.json?.code ?? 'ok'}); ativas=${anyActive}`,
            scenario: sim.scenario,
            seed: `${w.seeds.A}|${w.seeds.B}`,
            atGameMs: w.gameTime(),
          });
        }
        if (open) {
          // O debriefing de uma equipe nunca contem o gabarito da outra.
          const other = team.key === 'A' ? w.teams.B : w.teams.A;
          const otherTruth = w.truth(other.runId);
          const text = res.body;
          sim.findings.checked('GATE_DEBRIEFING_OWN_TRUTH_ONLY');
          // (O ranking lista o runId de todas as equipes por desenho; o que nao pode
          // aparecer e o gabarito da outra: paciente zero e seed.)
          if (text.includes(otherTruth.patientZeroAssetId) || text.includes(otherTruth.seed)) {
            sim.findings.violation({
              id: `GATE_FOREIGN_TRUTH:${team.key}`,
              kind: 'defect',
              severity: 'critica',
              title: 'O debriefing de uma equipe contem dados do gabarito da outra',
              detail: `equipe ${team.key}`,
              scenario: sim.scenario,
              seed: `${w.seeds.A}|${w.seeds.B}`,
              atGameMs: w.gameTime(),
            });
          }
        }
      }
      if (anyActive) sim.hooks.push({ ...hook, done: false, atWall: w.now() + everyMs });
    },
  };
  return hook;
}

// ---------------------------------------------------------------------------
// Rodada encerrada, sessao ainda ativa: nada de diagnostico nem rascunho
// ---------------------------------------------------------------------------

export function endedRunWriteProbe(): Hook {
  const runStatus = (sim: Sim, runId: string): string =>
    (sim.world.handle.db.prepare('SELECT status FROM match_teams WHERE id = ?').get(runId) as any).status;
  return {
    name: 'escrita apos o fim da rodada (sessao ainda em andamento)',
    when: (sim) => {
      if (sim.world.matchStatus() !== 'RUNNING') return false;
      const states = [sim.world.teams.A.runId, sim.world.teams.B.runId].map((id) => runStatus(sim, id));
      return states.includes('ACTIVE') && states.some((st) => st !== 'ACTIVE');
    },
    run: async (sim) => {
      const w = sim.world;
      const endedTeam = [w.teams.A, w.teams.B].find((t) => runStatus(sim, t.runId) !== 'ACTIVE')!;
      const bot = sim.bots.find((b) => b.runId === endedTeam.runId && /3$/.test(b.label))!;
      const truth = w.truth(endedTeam.runId);
      const score = () =>
        (w.handle.db.prepare('SELECT score FROM match_teams WHERE id = ?').get(endedTeam.runId) as any).score;
      const seq = () =>
        (w.handle.db.prepare('SELECT last_sequence AS s FROM match_teams WHERE id = ?').get(endedTeam.runId) as any).s;
      const before = { score: score(), seq: seq() };

      const submit = await bot.client.call('POST', `/api/runs/${endedTeam.runId}/commands`, {
        commandId: `fim-diagnostico-${w.now()}`,
        type: 'SUBMIT_DIAGNOSIS',
        payload: {
          patientZeroAssetId: truth.patientZeroAssetId,
          vector: truth.vector,
          evidenceIds: [],
          justification: 'tentativa depois do fim da rodada',
        },
      });
      const draft = await bot.client.call('POST', `/api/runs/${endedTeam.runId}/commands`, {
        commandId: `fim-rascunho-${w.now()}`,
        type: 'SAVE_INVESTIGATION_DRAFT',
        payload: { draft: { nota: 'depois do fim' } },
      });

      reportProbe(sim.findings, w, sim.scenario, {
        id: 'K2b',
        title:
          'Rodada ja encerrada (sessao ainda em andamento) aceita diagnostico e rascunho',
        confirmed:
          submit.json?.accepted === true || draft.json?.accepted === true || score() !== before.score || seq() !== before.seq,
        severity: 'critica',
        detail:
          `Equipe ${endedTeam.key} encerrada; SUBMIT_DIAGNOSIS -> HTTP ${submit.status} ${submit.json?.result ?? submit.json?.code}; ` +
          `SAVE_INVESTIGATION_DRAFT -> HTTP ${draft.status} ${draft.json?.result ?? draft.json?.code}; ` +
          `placar ${before.score} -> ${score()}, eventos ${before.seq} -> ${seq()}.`,
      });
    },
  };
}

// ---------------------------------------------------------------------------
// Pos-jogo: o fim da partida e o que ainda se consegue fazer depois dele
// ---------------------------------------------------------------------------

export async function postGameProbes(sim: Sim): Promise<void> {
  const w = sim.world;
  const f = sim.findings;

  // K1: a partida vira FINISHED quando todas as rodadas terminam?
  const gt1 = w.gameTime();
  w.setWall(w.now() + 5_000);
  w.tick();
  await sim.deliver();
  const status = w.matchStatus();
  w.setWall(w.now() + 60_000);
  const gt2 = w.gameTime();
  f.checked('FINISHED_CLOCK_FROZEN');
  if (status === 'FINISHED' && gt2 !== gt1) {
    f.violation({
      id: 'FINISHED_CLOCK_MOVES',
      kind: 'defect',
      severity: 'alta',
      title: 'O tempo de jogo continuou correndo depois de a sessao ir para FINISHED',
      detail: `${gt1} -> ${gt2}`,
      scenario: sim.scenario,
      seed: `${w.seeds.A}|${w.seeds.B}`,
      atGameMs: gt2,
    });
  }
  reportProbe(f, w, sim.scenario, {
    id: 'K1',
    title:
      'A partida nunca vai para FINISHED quando todas as rodadas terminam: o relogio segue correndo e a sessao segue "RUNNING"',
    confirmed: status !== 'FINISHED',
    severity: 'media',
    detail:
      `Com todas as rodadas encerradas, matches.status=${status}; o tempo de jogo foi de ${gt1} para ${gt2} ms em 65 s de parede. ` +
      'TerminalResolver.finishMatchIfAllRunsEnded existe (terminal-resolver.ts:57) mas nao tem chamador em apps/api/src. ' +
      'Efeito pratico: a sessao nunca sai de RUNNING e o scheduler segue fazendo checkpoint do relogio dela a cada segundo para sempre (a liberacao de resultados nao e afetada: ela olha o status das rodadas).',
  });

  // K2: dar para pontuar depois do fim, usando o gabarito do debriefing?
  const bot = sim.bots.find((b) => b.label === 'B3');
  if (bot) {
    const results = await bot.client.call('GET', `/api/matches/${w.matchId}/results`);
    const debrief = results.json?.debriefing;
    const attempts = (
      w.handle.db.prepare('SELECT COUNT(*) AS c FROM investigation_attempts WHERE run_id = ?').get(bot.runId) as any
    ).c;
    const scoreBefore = (w.handle.db.prepare('SELECT score FROM match_teams WHERE id = ?').get(bot.runId) as any).score;
    const eventsBefore = (w.handle.db.prepare('SELECT last_sequence AS s FROM match_teams WHERE id = ?').get(bot.runId) as any).s;
    if (debrief?.vector && debrief?.patientZero?.assetId && attempts < 3) {
      const draft = await bot.client.call('POST', `/api/runs/${bot.runId}/commands`, {
        commandId: `pos-jogo-rascunho-${Date.now()}`,
        type: 'SAVE_INVESTIGATION_DRAFT',
        payload: { draft: { nota: 'escrito depois do fim' } },
      });
      const submit = await bot.client.call('POST', `/api/runs/${bot.runId}/commands`, {
        commandId: `pos-jogo-diagnostico-${Date.now()}`,
        type: 'SUBMIT_DIAGNOSIS',
        payload: {
          patientZeroAssetId: debrief.patientZero.assetId,
          vector: debrief.vector,
          evidenceIds: [],
          justification: 'copiado do debriefing',
        },
      });
      const scoreAfter = (w.handle.db.prepare('SELECT score FROM match_teams WHERE id = ?').get(bot.runId) as any).score;
      const eventsAfter = (w.handle.db.prepare('SELECT last_sequence AS s FROM match_teams WHERE id = ?').get(bot.runId) as any).s;
      reportProbe(f, w, sim.scenario, {
        id: 'K2',
        title:
          'Depois do fim da rodada ainda e possivel enviar diagnostico (e pontuar +500) usando o gabarito lido no debriefing',
        confirmed: scoreAfter > scoreBefore || submit.json?.accepted === true,
        severity: 'critica',
        detail:
          `Rodada ${bot.team.key} ja encerrada, ${attempts} de 3 tentativas usadas. SUBMIT_DIAGNOSIS com a resposta do debriefing -> HTTP ${submit.status} ${submit.json?.result ?? ''} ` +
          `(accepted=${submit.json?.accepted}); placar ${scoreBefore} -> ${scoreAfter}; eventos publicados depois do fim: ${eventsAfter - eventsBefore}. ` +
          `SAVE_INVESTIGATION_DRAFT depois do fim -> HTTP ${draft.status} ${draft.json?.result ?? ''}. ` +
          'Causa provavel: dispatchDraft/dispatchDiagnosis nao checam o status da run (command-dispatcher.ts:101-106).',
        evidence: { submit: submit.json, draft: draft.json },
      });
    } else {
      f.probe({
        id: 'K2',
        title: 'Diagnostico depois do fim da rodada',
        status: 'not-reproduced',
        scenario: sim.scenario,
        detail: `Nao testavel neste cenario (debriefing=${!!debrief}, tentativas usadas=${attempts}/3).`,
      });
    }
  }

  // Comandos de jogo depois do fim: sempre recusados.
  const a1 = sim.bots.find((b) => b.label === 'A1');
  if (a1) {
    const asset = (w.handle.db.prepare("SELECT id, ip FROM assets WHERE run_id = ? AND role = 'BUSINESS_PC' LIMIT 1").get(a1.runId) as any);
    await a1.cmd('CREATE_FILE', asset.id, { name: 'depois-do-fim' });
    await a1.cmd('DISABLE_NIC', asset.id, {});
  }
}
