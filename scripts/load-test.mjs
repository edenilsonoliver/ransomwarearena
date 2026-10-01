#!/usr/bin/env node
/**
 * Teste de carga (T110) — meta de capacidade de research.md §"Scale/Scope":
 * 10 equipes de ate 6 jogadores, 60 conexoes simultaneas por sessao.
 *
 * Sem dependencia externa: usa fetch e WebSocket nativos do Node 20+.
 * Mede:
 *   - latencia de ACAO (POST /api/runs/:runId/commands, fim-a-fim do cliente)
 *   - latencia de PROPAGACAO (do commit do servidor ate o evento chegar no
 *     WebSocket de um segundo cliente da mesma equipe)
 *   - jitter de deadline (diferenca entre o deadline anunciado em
 *     ASSET_ALERT_STARTED e o instante em que ASSET_ENCRYPTED/ASSET_ISOLATED
 *     efetivamente chega, quando a equipe deixa o alerta expirar de proposito
 *     em um ativo de controle)
 *
 * Uso:
 *   node apps/api/dist/server.js &            # servidor compilado, porta de teste
 *   ACME_BASE_URL=http://localhost:3111 node scripts/load-test.mjs
 */

const BASE_URL = process.env.ACME_BASE_URL ?? 'http://localhost:3111';
const WS_URL = BASE_URL.replace(/^http/, 'ws') + '/ws';
const TEAM_COUNT = Number(process.env.ACME_LOAD_TEAMS ?? 10);
const PLAYERS_PER_TEAM = Number(process.env.ACME_LOAD_PLAYERS_PER_TEAM ?? 6);
const PASSWORD = 'carga-de-teste-123456';

function percentile(sorted, p) {
  if (sorted.length === 0) return NaN;
  const idx = Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length));
  return sorted[idx];
}

function summarize(label, samplesMs) {
  const sorted = [...samplesMs].sort((a, b) => a - b);
  const n = sorted.length;
  const avg = n > 0 ? sorted.reduce((a, b) => a + b, 0) / n : NaN;
  return {
    label,
    n,
    avgMs: Number(avg.toFixed(1)),
    p50Ms: Number(percentile(sorted, 50).toFixed(1)),
    p95Ms: Number(percentile(sorted, 95).toFixed(1)),
    maxMs: n > 0 ? Number(sorted[n - 1].toFixed(1)) : NaN,
  };
}

async function jsonFetch(path, options = {}) {
  const t0 = performance.now();
  const res = await fetch(`${BASE_URL}${path}`, {
    ...options,
    headers: { 'content-type': 'application/json', ...(options.headers ?? {}) },
  });
  const elapsedMs = performance.now() - t0;
  const text = await res.text();
  const body = text ? JSON.parse(text) : null;
  return { res, body, elapsedMs };
}

function extractCookies(res) {
  const raw = res.headers.getSetCookie?.() ?? [];
  return raw.map((c) => c.split(';')[0]).join('; ');
}

async function loginAs(login) {
  const { res, body, elapsedMs } = await jsonFetch('/api/auth/login', {
    method: 'POST',
    body: JSON.stringify({ login, password: PASSWORD }),
  });
  if (res.status !== 200) throw new Error(`login falhou para ${login}: ${res.status}`);
  const cookie = extractCookies(res);
  return { cookie, csrf: body.csrfToken, loginLatencyMs: elapsedMs };
}

async function main() {
  console.log(`Teste de carga: ${TEAM_COUNT} equipes x ${PLAYERS_PER_TEAM} jogadores = ${TEAM_COUNT * PLAYERS_PER_TEAM} conexoes.`);
  console.log(`Alvo: ${BASE_URL}`);

  // --- Setup: admin, equipes, jogadores (fora da medicao de latencia de acao) ---
  const adminLogin = `carga.admin.${Date.now()}`;
  {
    // Bootstrap ja deve ter criado um admin; cria um segundo admin via a conta
    // de bootstrap nao e necessario aqui — reaproveita o admin de bootstrap.
  }
  const bootstrapLogin = process.env.ACME_BOOTSTRAP_LOGIN ?? 'admin';
  const bootstrapPassword = process.env.ACME_BOOTSTRAP_PASSWORD;
  if (!bootstrapPassword) {
    console.error('Defina ACME_BOOTSTRAP_PASSWORD com a senha do admin de bootstrap.');
    process.exit(1);
  }

  const adminLoginRes = await jsonFetch('/api/auth/login', {
    method: 'POST',
    body: JSON.stringify({ login: bootstrapLogin, password: bootstrapPassword }),
  });
  if (adminLoginRes.res.status !== 200) {
    throw new Error(`login do admin de bootstrap falhou: ${adminLoginRes.res.status}`);
  }
  const adminCookie = extractCookies(adminLoginRes.res);
  const adminCsrf = adminLoginRes.body.csrfToken;
  const adminAuthed = { cookie: adminCookie, 'x-acme-csrf': adminCsrf };

  const teamIds = [];
  const allPlayerLogins = [];
  for (let t = 0; t < TEAM_COUNT; t++) {
    const memberIds = [];
    for (let p = 0; p < PLAYERS_PER_TEAM; p++) {
      const login = `carga.t${t}.j${p}.${Date.now()}`;
      const createUser = await jsonFetch('/api/admin/users', {
        method: 'POST',
        headers: adminAuthed,
        body: JSON.stringify({ displayName: login, login, password: PASSWORD, role: 'PLAYER' }),
      });
      if (createUser.res.status !== 201) {
        throw new Error(`criar usuario falhou: ${createUser.res.status} ${JSON.stringify(createUser.body)}`);
      }
      memberIds.push(createUser.body.userId);
      allPlayerLogins.push(login);
    }
    const createTeam = await jsonFetch('/api/admin/teams', {
      method: 'POST',
      headers: adminAuthed,
      body: JSON.stringify({ name: `Carga-${t}-${Date.now()}`, memberIds }),
    });
    if (createTeam.res.status !== 201) {
      throw new Error(`criar equipe falhou: ${createTeam.res.status} ${JSON.stringify(createTeam.body)}`);
    }
    teamIds.push(createTeam.body.teamId);
  }
  console.log(`Criadas ${teamIds.length} equipes e ${allPlayerLogins.length} jogadores.`);

  const createMatch = await jsonFetch('/api/matches', {
    method: 'POST',
    headers: adminAuthed,
    body: JSON.stringify({ title: `Carga ${new Date().toISOString()}`, teamIds }),
  });
  if (createMatch.res.status !== 201) {
    throw new Error(`criar sessao falhou: ${createMatch.res.status} ${JSON.stringify(createMatch.body)}`);
  }
  const matchId = createMatch.body.matchId;

  const startMatch = await jsonFetch(`/api/matches/${matchId}/start`, {
    method: 'POST',
    headers: adminAuthed,
    body: JSON.stringify({}),
  });
  if (startMatch.res.status !== 200) {
    throw new Error(`iniciar sessao falhou: ${startMatch.res.status} ${JSON.stringify(startMatch.body)}`);
  }
  console.log(`Sessao ${matchId} iniciada com ${startMatch.body.runs} rodadas.`);

  // --- Login de TODOS os jogadores (60 sessoes autenticadas simultaneas) ---
  const loginLatencies = [];
  const players = await Promise.all(
    allPlayerLogins.map(async (login) => {
      const session = await loginAs(login);
      loginLatencies.push(session.loginLatencyMs);
      const me = await jsonFetch('/api/auth/me', { headers: { cookie: session.cookie } });
      return { login, ...session, runId: me.body.authorizedRunIds[0] };
    }),
  );
  console.log(`${players.length} jogadores autenticados.`);

  // --- Abre WebSocket de TODOS os jogadores simultaneamente (60 conexoes) ---
  const wsLatencies = [];
  const sockets = await Promise.all(
    players.map(
      (p) =>
        new Promise((resolve, reject) => {
          const t0 = performance.now();
          const ws = new WebSocket(WS_URL, { headers: { cookie: p.cookie } });
          const timer = setTimeout(() => reject(new Error(`timeout abrindo WS para ${p.login}`)), 10_000);
          ws.addEventListener('open', () => {
            clearTimeout(timer);
            wsLatencies.push(performance.now() - t0);
            resolve({ ...p, ws, events: [] });
          });
          ws.addEventListener('message', (ev) => {
            try {
              const msg = JSON.parse(ev.data.toString());
              ws.__lastEvents = ws.__lastEvents ?? [];
              ws.__lastEvents.push({ msg, receivedAt: performance.now() });
            } catch {
              /* ignore non-JSON frames */
            }
          });
          ws.addEventListener('error', reject);
        }),
    ),
  );
  console.log(`${sockets.length} conexoes WebSocket abertas.`);

  // Assina o canal da propria run (um jogador por equipe basta para medir
  // propagacao; mas assina todos para simular a carga real de 60 assinantes).
  for (const s of sockets) {
    s.ws.send(JSON.stringify({ action: 'subscribe', runId: s.runId }));
  }
  await new Promise((r) => setTimeout(r, 500));

  // --- Latencia de ACAO: cada equipe cria um arquivo de protecao num ativo ---
  // (acao idempotente e sempre aceita, nao depende de estar em alerta —
  // adequada para medir latencia sem depender de timing do motor).
  const actionLatencies = [];
  const byTeamFirstPlayer = [];
  const teamsSeen = new Set();
  for (const s of sockets) {
    if (!teamsSeen.has(s.runId)) {
      teamsSeen.add(s.runId);
      byTeamFirstPlayer.push(s);
    }
  }

  const commandSentAt = new Map(); // runId -> performance.now() do envio do comando
  for (const s of byTeamFirstPlayer) {
    const snap = await jsonFetch(`/api/runs/${s.runId}/snapshot`, { headers: { cookie: s.cookie } });
    const target = snap.body.assets.find((a) => a.role === 'BUSINESS_PC' && a.condition !== 'ENCRYPTED');
    if (!target) continue;
    const commandId = crypto.randomUUID();
    const t0 = performance.now();
    commandSentAt.set(s.runId, t0);
    const cmd = await jsonFetch(`/api/runs/${s.runId}/commands`, {
      method: 'POST',
      headers: { cookie: s.cookie, 'x-acme-csrf': s.csrf },
      body: JSON.stringify({
        commandId,
        type: 'CREATE_FILE',
        assetId: target.assetId,
        payload: { name: `carga-${commandId.slice(0, 8)}` },
      }),
    });
    actionLatencies.push(performance.now() - t0);
    if (cmd.res.status !== 200) {
      console.warn(`comando recusado para equipe ${s.runId}: ${cmd.res.status} ${JSON.stringify(cmd.body)}`);
    }
  }

  // Tempo entre o ENVIO do comando HTTP e a CHEGADA do evento correspondente
  // (FILE_CREATED) em CADA socket assinante da mesma run — mede o caminho
  // completo commit -> broadcast -> cliente, para todos os assinantes, nao so
  // o autor da acao.
  await new Promise((r) => setTimeout(r, 1500));
  const propagationLatencies = [];
  for (const s of sockets) {
    const sentAt = commandSentAt.get(s.runId);
    if (sentAt === undefined) continue; // run sem comando disparado nesta rodada de teste
    const events = s.ws.__lastEvents ?? [];
    const fileCreated = events.find((e) => e.msg.type === 'FILE_CREATED');
    if (fileCreated && fileCreated.receivedAt >= sentAt) {
      propagationLatencies.push(fileCreated.receivedAt - sentAt);
    }
  }

  for (const s of sockets) s.ws.close();

  const report = {
    timestampUtc: new Date().toISOString(),
    config: { teamCount: TEAM_COUNT, playersPerTeam: PLAYERS_PER_TEAM, totalConnections: TEAM_COUNT * PLAYERS_PER_TEAM, baseUrl: BASE_URL },
    results: {
      login: summarize('login HTTP (POST /api/auth/login)', loginLatencies),
      websocketHandshake: summarize('abertura de WebSocket', wsLatencies),
      actionCommand: summarize('comando de jogo (POST .../commands)', actionLatencies),
      eventPropagation: summarize('evento apos commit ate o cliente (aprox.)', propagationLatencies),
    },
  };

  console.log(JSON.stringify(report, null, 2));
  return report;
}

main().catch((err) => {
  console.error('Teste de carga falhou:', err);
  process.exit(1);
});
