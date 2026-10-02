/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * S3 — sondas de autorizacao e de sessao, cada uma em condicoes controladas.
 * Usa um mundo proprio (nao interfere nas partidas de jogo).
 */
import { Client, flushIo } from './client.js';
import type { Findings } from './findings.js';
import { reportProbe } from './probes.js';
import { PASSWORD, T0, World } from './world.js';

async function newUser(w: World, login: string): Promise<string> {
  const res = await w.admin.call('POST', '/api/admin/users', {
    displayName: login,
    login,
    password: PASSWORD,
    role: 'PLAYER',
  });
  if (res.status !== 201) throw new Error(`criar ${login}: ${res.status} ${res.body}`);
  return res.json.userId;
}

async function newTeam(w: World, name: string, memberIds: string[]): Promise<string> {
  const res = await w.admin.call('POST', '/api/admin/teams', { name, memberIds });
  if (res.status !== 201) throw new Error(`criar equipe ${name}: ${res.status} ${res.body}`);
  return res.json.teamId;
}

export async function runSecurityProbes(findings: Findings, scenario = 'S3-seguranca'): Promise<void> {
  const w = await World.create({ seedA: 'sec-a', seedB: 'sec-b' });
  try {
    await w.enterLobby();
    await w.start();

    // ------------------------------------------------------------------ K10a
    // Segundo login do mesmo usuario revoga o primeiro; o WebSocket antigo continua?
    const first = w.teams.A.players[0]!;
    await first.openWs(w.teams.A.runId, 0);
    const second = new Client(() => w.app, 'A1-segundo-login', w.transcript, () => Date.now());
    const relog = await second.loginAs('sim.a1', PASSWORD);
    const oldHttp = await first.call('GET', `/api/runs/${w.teams.A.runId}/snapshot`);
    const before = first.events.length;
    w.setWall(w.startedAtWall + 45_000);
    w.tick();
    await flushIo();
    const wsStillReceiving = first.events.length > before;
    reportProbe(findings, w, scenario, {
      id: 'K10a',
      title:
        'WebSocket aberto continua recebendo eventos depois que a sessao foi revogada (segundo login do mesmo usuario)',
      confirmed: relog.status === 200 && oldHttp.status === 401 && wsStillReceiving,
      kind: 'design',
      severity: 'media',
      detail:
        `O segundo login (HTTP ${relog.status}) invalidou o cookie antigo (GET snapshot -> HTTP ${oldHttp.status}), ` +
        `mas o socket antigo ${wsStillReceiving ? 'continuou' : 'parou de'} receber eventos (${first.events.length - before} novos).`,
    });

    // Desativar a conta de um jogador tambem nao derruba o socket.
    const target = w.teams.A.players[1]!;
    await target.openWs(w.teams.A.runId, 0);
    const userId = target.userId;
    const deactivated = await w.admin.call('PATCH', `/api/admin/users/${userId}`, { active: false });
    const httpAfter = await target.call('GET', `/api/runs/${w.teams.A.runId}/snapshot`);
    const evBefore = target.events.length;
    w.setWall(Date.now() + 20_000);
    w.tick();
    await flushIo();
    reportProbe(findings, w, scenario, {
      id: 'K10b',
      title: 'Usuario desativado pelo administrador continua recebendo eventos pelo WebSocket ja aberto',
      confirmed: deactivated.status === 200 && httpAfter.status === 401 && target.events.length > evBefore,
      kind: 'design',
      severity: 'media',
      detail: `PATCH active=false -> HTTP ${deactivated.status}; HTTP do jogador -> ${httpAfter.status}; novos eventos no socket: ${target.events.length - evBefore}.`,
    });
    await w.admin.call('PATCH', `/api/admin/users/${userId}`, { active: true });

    // ------------------------------------------------------------------ K10c
    // Bloqueio de login: quem erra a senha de OUTRO bloqueia a conta dele?
    await newUser(w, 'sim.vitima');
    const attacker = new Client(() => w.app, 'atacante', w.transcript, () => Date.now());
    const codes: number[] = [];
    for (let i = 0; i < 6; i += 1) {
      codes.push((await attacker.loginAs('sim.vitima', `errada-${i}-aaaaaaaa`)).status);
    }
    const victim = new Client(() => w.app, 'vitima', w.transcript, () => Date.now());
    const victimTry = await victim.loginAs('sim.vitima', PASSWORD);
    w.setWall(Date.now() + 5 * 60_000 + 1_000);
    const victimLater = await victim.loginAs('sim.vitima', PASSWORD);
    reportProbe(findings, w, scenario, {
      id: 'K10c',
      title: 'Qualquer pessoa pode bloquear o login de outra conta por 5 minutos errando a senha dela (bloqueio direcionado)',
      confirmed: victimTry.status === 429,
      accepted: true, // decisao do produto: manter o bloqueio por tentativas
      kind: 'design',
      severity: 'media',
      detail:
        `6 tentativas erradas por outra pessoa -> HTTP ${codes.join(',')}; a vitima com a senha CORRETA -> HTTP ${victimTry.status}; ` +
        `apos 5 min -> HTTP ${victimLater.status}. Em sala de aula, um aluno poderia bloquear o login de um colega no meio da partida.`,
    });

    // ------------------------------------------------------------------ K4/K5/K3c
    // Segunda partida, com outras equipes, e um usuario em duas equipes.
    const u1 = await newUser(w, 'sim.c1');
    const u2 = await newUser(w, 'sim.d1');
    const shared = await newUser(w, 'sim.compartilhado');
    const teamC = await newTeam(w, 'Equipe C', [u1, shared]);

    // K5: escalar em uma 2a equipe quem ja integra a Equipe C deve ser recusado.
    const dTry = await w.admin.call('POST', '/api/admin/teams', {
      name: 'Equipe D',
      memberIds: [u2, shared],
    });
    reportProbe(findings, w, scenario, {
      id: 'K5',
      title: 'Um usuario pode ser escalado em duas equipes ao mesmo tempo',
      confirmed: dTry.status === 201,
      kind: 'design',
      severity: 'media',
      detail:
        `POST /admin/teams (Equipe D incluindo quem ja esta na Equipe C) -> HTTP ${dTry.status} ${dTry.json?.code ?? ''}. ` +
        'Esperado: 409 USER_ALREADY_IN_TEAM e a Equipe D nao ser criada.',
    });
    const teamD = dTry.status === 201 ? (dTry.json.teamId as string) : await newTeam(w, 'Equipe D', [u2]);
    const m2 = await w.facilitator.call('POST', '/api/matches', {
      title: 'Segunda partida',
      teamIds: [teamC, teamD],
    });
    const m2Id: string = m2.json.matchId;

    const player = w.teams.A.players[2]!; // jogador da partida 1, de fora da partida 2
    const detail = await player.call('GET', `/api/matches/${m2Id}`);
    const board = await player.call('GET', `/api/matches/${m2Id}/leaderboard`);
    const readyOutsider = await player.call('POST', `/api/matches/${m2Id}/ready`, {});
    const readyMissing = await player.call('POST', '/api/matches/00000000-0000-4000-8000-000000000000/ready', {});
    reportProbe(findings, w, scenario, {
      id: 'K4',
      title:
        'Jogador de uma partida le placar e dados de OUTRA partida e confirma prontidao nela (ou numa partida inexistente)',
      confirmed:
        board.status === 200 || detail.status === 200 || readyOutsider.status === 200 || readyMissing.status === 200,
      severity: 'media',
      detail:
        `jogador da partida 1 -> GET /matches/<partida 2>: HTTP ${detail.status}; leaderboard: HTTP ${board.status}; ` +
        `POST ready (nao e membro): HTTP ${readyOutsider.status}; POST ready em partida inexistente: HTTP ${readyMissing.status}.`,
    });

    const start2 = await w.facilitator.call('POST', `/api/matches/${m2Id}/start`, { forceWithAbsent: true });
    findings.checked('SECOND_MATCH_STARTS');
    void start2;

    const cancelOutsider = await w.outsiderFacilitator.call('POST', `/api/matches/${m2Id}/cancel`, {
      reason: 'cancelamento por facilitador que nao e da partida',
    });
    const m2Status = (w.handle.db.prepare('SELECT status FROM matches WHERE id = ?').get(m2Id) as any).status;
    reportProbe(findings, w, scenario, {
      id: 'K3c',
      title: 'Facilitador que nao e da partida consegue CANCELA-LA',
      confirmed: cancelOutsider.status === 200 && m2Status === 'CANCELLED',
      severity: 'alta',
      detail: `POST cancel pelo facilitador externo -> HTTP ${cancelOutsider.status}; status final da partida 2: ${m2Status}.`,
    });

    // O facilitador ATRIBUIDO continua podendo cancelar, e as rodadas ficam inertes.
    const cancelOwner = await w.facilitator.call('POST', `/api/matches/${m2Id}/cancel`, {
      reason: 'cancelamento pelo facilitador da sessao',
    });
    const cancelledRuns = w.handle.db
      .prepare('SELECT status FROM match_teams WHERE match_id = ?')
      .all(m2Id) as { status: string }[];
    findings.checked('CANCEL_BY_OWNER_WORKS');
    if (cancelOwner.status !== 200 || cancelledRuns.some((r) => r.status !== 'CANCELLED')) {
      findings.violation({
        id: 'CANCEL_BY_OWNER_FAILED',
        kind: 'defect',
        severity: 'alta',
        title: 'O facilitador da sessao nao conseguiu cancela-la (ou as rodadas nao ficaram CANCELLED)',
        detail: `HTTP ${cancelOwner.status}; rodadas: ${JSON.stringify(cancelledRuns)}`,
        scenario,
        seed: `${w.seeds.A}|${w.seeds.B}`,
        atGameMs: w.gameTime(),
      });
    }
  } finally {
    await w.close();
  }
  void T0;
}
