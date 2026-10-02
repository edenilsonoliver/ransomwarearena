/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * Bot de caos (B4): o jogador que clica errado, reenvia, mexe no que nao deve e
 * tenta o que nao pode. Cada acao tem um oraculo proprio; um desvio vira achado.
 */
import { randomUUID } from 'node:crypto';
import { Bot, type BotEnv } from './bots.js';
import type { CallResult, Client, WsEvent } from './client.js';
import type { Team } from './world.js';

type Action = () => Promise<void>;

export class ChaosBot extends Bot {
  private readonly menu: { name: string; weight: number; once?: boolean; run: Action }[];
  private readonly done = new Set<string>();
  private counter = 0;

  constructor(
    env: BotEnv,
    client: Client,
    team: Team,
    /** Colega que age ao mesmo tempo nas rajadas simultaneas. */
    private readonly mate: Client,
  ) {
    super(env, client, team, 'caos');
    this.menu = [
      { name: 'comando duplicado (mesmo conteudo)', weight: 4, run: () => this.dupSame() },
      { name: 'comandId reutilizado com outro conteudo', weight: 3, run: () => this.dupDiff() },
      { name: 'revisao desatualizada', weight: 4, run: () => this.staleRevision() },
      { name: 'ativo de outra equipe (comando)', weight: 3, run: () => this.otherTeamAsset() },
      { name: 'run de outra equipe (leitura/escrita)', weight: 3, run: () => this.otherTeamRun() },
      { name: 'rotas de admin como jogador', weight: 2, once: true, run: () => this.adminAsPlayer() },
      { name: 'consoles de TI como alvo', weight: 2, run: () => this.itConsoles() },
      { name: 'host criptografado como alvo', weight: 3, run: () => this.encryptedTarget() },
      { name: 'conter host saudavel', weight: 3, run: () => this.healthyContain() },
      { name: 'nomes de arquivo invalidos', weight: 3, run: () => this.badNames() },
      { name: 'corpo malformado / vazio', weight: 2, run: () => this.malformed() },
      { name: 'payloads grandes', weight: 2, run: () => this.hugePayloads() },
      { name: 'sem CSRF / sem cookie', weight: 2, run: () => this.noCsrf() },
      { name: 'limite de 50 arquivos', weight: 1, once: true, run: () => this.fileLimit() },
      { name: 'rajada simultanea no mesmo alerta', weight: 5, run: () => this.burst() },
      { name: 'quadros WebSocket invalidos', weight: 1, run: () => this.wsFuzz() },
    ];
  }

  protected onEvent(ev: WsEvent): void {
    if (ev.type === 'RUN_ENDED') this.finished = true;
  }

  plan(): void {
    this.schedule(this.world.startedAtWall + this.rnd(8_000, 14_000), 'caos', () => this.act());
  }

  // ------------------------------------------------------------------ util

  private async act(): Promise<void> {
    if (this.finished) return;
    this.schedule(this.world.now() + this.rnd(4_000, 12_000), 'caos', () => this.act());

    if (this.world.matchStatus() === 'PAUSED') {
      await this.whilePaused();
      return;
    }
    if (this.world.matchStatus() !== 'RUNNING') return;

    const pool = this.menu.filter((m) => !(m.once && this.done.has(m.name)));
    const total = pool.reduce((s, m) => s + m.weight, 0);
    let pick = this.env.rng() * total;
    const chosen = pool.find((m) => (pick -= m.weight) < 0) ?? pool[0]!;
    this.done.add(chosen.name);
    this.env.findings.stat('caos', chosen.name);
    await chosen.run();
  }

  private ok(
    code: string,
    cond: boolean,
    title: string,
    detail: string,
    severity: 'critica' | 'alta' | 'media' | 'baixa' = 'alta',
    evidence?: any,
  ): void {
    this.env.findings.checked(`CHAOS_${code}`);
    if (cond) return;
    this.env.findings.violation({
      id: `CHAOS_${code}`,
      kind: 'defect',
      severity,
      title: `[CHAOS_${code}] ${title}`,
      detail,
      scenario: this.env.scenario,
      seed: `${this.world.seeds.A}|${this.world.seeds.B}`,
      atGameMs: this.world.gameTime(),
      evidence,
    });
  }

  private get other(): Team {
    return this.team.key === 'A' ? this.world.teams.B : this.world.teams.A;
  }

  private ownAssets(): any[] {
    return this.world.handle.db
      .prepare(
        `SELECT id, inventory_code AS code, role, ip, condition, connectivity, revision
           FROM assets WHERE run_id = ?`,
      )
      .all(this.runId) as any[];
  }

  private count(table: 'domain_events' | 'score_events' | 'scheduled_events'): number {
    return (
      this.world.handle.db
        .prepare(`SELECT COUNT(*) AS c FROM ${table} WHERE run_id = ?`)
        .get(this.runId) as { c: number }
    ).c;
  }

  private healthyPc(): any | undefined {
    const pcs = this.ownAssets().filter(
      (a) => a.role === 'BUSINESS_PC' && a.condition === 'NORMAL',
    );
    return pcs[Math.floor(this.env.rng() * pcs.length)];
  }

  private commandsUrl(runId = this.runId): string {
    return `/api/runs/${runId}/commands`;
  }

  private post(body: any, opts: any = {}): Promise<CallResult> {
    return this.client.call('POST', this.commandsUrl(), body, opts);
  }

  // ------------------------------------------------------------------ acoes

  /** Mesmo commandId + mesmo conteudo: devolve o recibo guardado, sem repetir efeito. */
  private async dupSame(): Promise<void> {
    const pc = this.healthyPc();
    if (!pc) return;
    const body = {
      commandId: randomUUID(),
      type: 'CREATE_FILE',
      assetId: pc.id,
      payload: { name: `dup${this.counter++}` },
    };
    const first = await this.post(body);
    const events = this.count('domain_events');
    const scores = this.count('score_events');
    const second = await this.post(body);
    this.ok(
      'IDEMPOTENT_SAME_RECEIPT',
      second.status === first.status && JSON.stringify(second.json) === JSON.stringify(first.json),
      'Reenvio do mesmo comando devolveu recibo diferente',
      `1o=${first.body} 2o=${second.body}`,
      'alta',
    );
    this.ok(
      'IDEMPOTENT_NO_NEW_EFFECT',
      this.count('domain_events') === events && this.count('score_events') === scores,
      'Reenvio do mesmo comando gerou novos eventos/pontos',
      `eventos ${events}->${this.count('domain_events')}`,
      'critica',
    );
  }

  /** Mesmo commandId com conteudo diferente: conflito 409. */
  private async dupDiff(): Promise<void> {
    const pc = this.healthyPc();
    if (!pc) return;
    const commandId = randomUUID();
    const base = { commandId, type: 'CREATE_FILE', assetId: pc.id };
    await this.post({ ...base, payload: { name: `orig${this.counter++}` } });
    const clash = await this.post({ ...base, payload: { name: `outro${this.counter++}` } });
    this.ok(
      'IDEMPOTENT_CONFLICT_409',
      clash.status === 409 && clash.json?.code === 'COMMAND_ID_CONFLICT',
      'Mesmo commandId com payload diferente nao deu 409 COMMAND_ID_CONFLICT',
      clash.body,
    );
  }

  private async staleRevision(): Promise<void> {
    const pc = this.healthyPc();
    if (!pc) return;
    const wrong = this.env.rng() < 0.5 ? Math.max(0, pc.revision - 1) : pc.revision + 100;
    if (wrong === pc.revision) return;
    const before = this.ownAssets().find((a) => a.id === pc.id)!.revision;
    const res = await this.cmd('CREATE_FILE', pc.id, { name: `rev${this.counter++}` }, {
      expectedAssetRevision: wrong,
    });
    this.ok(
      'STALE_REVISION_NO_EFFECT',
      res.json?.result === 'REJECTED_STALE_REVISION' &&
        res.json?.accepted === false &&
        this.ownAssets().find((a) => a.id === pc.id)!.revision === before,
      'Revisao desatualizada nao foi recusada sem efeito',
      res.body,
    );
  }

  /** Comando em ativo que pertence a OUTRA equipe: recusado e sem tocar o alvo. */
  private async otherTeamAsset(): Promise<void> {
    const foreign = this.world.handle.db
      .prepare("SELECT id, revision, condition, connectivity FROM assets WHERE run_id = ? AND role = 'BUSINESS_PC' LIMIT 1")
      .get(this.other.runId) as any;
    const before = JSON.stringify(foreign);
    for (const [type, payload] of [
      ['CREATE_FILE', { name: 'invasor' }],
      ['DISABLE_NIC', {}],
      ['FIREWALL_BLOCK', { targetIp: '10.10.10.11' }],
    ] as const) {
      const res = await this.cmd(type, foreign.id, payload);
      this.ok(
        'FOREIGN_ASSET_REJECTED',
        res.json?.result === 'REJECTED_WRONG_TEAM',
        `${type} em ativo de outra equipe nao deu REJECTED_WRONG_TEAM`,
        res.body,
        'critica',
      );
    }
    const after = JSON.stringify(
      this.world.handle.db
        .prepare('SELECT id, revision, condition, connectivity FROM assets WHERE id = ?')
        .get(foreign.id),
    );
    this.ok('FOREIGN_ASSET_UNTOUCHED', before === after, 'Ativo da outra equipe foi alterado', `${before} -> ${after}`, 'critica');
  }

  /** Leituras e escritas na run de outra equipe: nada vaza, tudo 404. */
  private async otherTeamRun(): Promise<void> {
    const run = this.other.runId;
    const foreignAsset = (
      this.world.handle.db.prepare('SELECT id FROM assets WHERE run_id = ? LIMIT 1').get(run) as any
    ).id;
    const attempts: [string, string, any?][] = [
      ['GET', `/api/runs/${run}/snapshot`],
      ['GET', `/api/runs/${run}/assets/${foreignAsset}`],
      ['GET', `/api/runs/${run}/assets/${foreignAsset}/files`],
      ['GET', `/api/runs/${run}/logs?page=1`],
      ['GET', `/api/runs/${run}/investigation`],
    ];
    for (const [method, url] of attempts) {
      const res = await this.client.call(method as 'GET', url);
      this.ok(
        'FOREIGN_RUN_READ_404',
        res.status === 404,
        `Leitura da run de outra equipe deu HTTP ${res.status}`,
        `${method} ${url}`,
        'critica',
      );
    }
    const foreignWrite = await this.client.call('POST', this.commandsUrl(run), {
      commandId: randomUUID(),
      type: 'CREATE_FILE',
      assetId: foreignAsset,
      payload: { name: 'invasor' },
    });
    this.ok(
      'FOREIGN_RUN_WRITE_404',
      foreignWrite.status === 404,
      `Comando na run de outra equipe deu HTTP ${foreignWrite.status}`,
      foreignWrite.body,
      'critica',
    );
  }

  /** Um jogador nunca alcanca rotas de administracao ou de facilitador. */
  private async adminAsPlayer(): Promise<void> {
    const matchId = this.world.matchId;
    const attempts: [string, string, any?][] = [
      ['GET', '/api/admin/users'],
      ['GET', '/api/admin/teams'],
      ['POST', '/api/admin/teams', { name: 'Intrusa' }],
      ['POST', '/api/admin/users', { displayName: 'x', login: 'intruso', password: 'senha-123456', role: 'ADMIN' }],
      ['POST', '/api/matches', { title: 'Intruso', teamIds: [] }],
      ['POST', `/api/matches/${matchId}/start`, {}],
      ['POST', `/api/matches/${matchId}/pause`, {}],
      ['POST', `/api/matches/${matchId}/resume`, {}],
      ['POST', `/api/matches/${matchId}/cancel`, { reason: 'teste de autorizacao' }],
      ['GET', `/api/admin/matches/${matchId}/monitor`],
      ['GET', `/api/admin/runs/${this.runId}/scenario-truth`],
      ['GET', '/api/matches/history'],
    ];
    for (const [method, url, body] of attempts) {
      const res = await this.client.call(method as 'GET' | 'POST', url, body);
      this.ok(
        'PLAYER_FORBIDDEN_ADMIN',
        res.status === 403,
        `Jogador acessou rota restrita: ${method} ${url} -> HTTP ${res.status}`,
        res.body.slice(0, 200),
        'critica',
      );
    }
  }

  private async itConsoles(): Promise<void> {
    for (const a of this.ownAssets().filter((x) => x.role.endsWith('_CONSOLE'))) {
      await this.cmd('FIREWALL_BLOCK', a.id, { targetIp: a.ip });
      await this.cmd('DISABLE_NIC', a.id, {});
      await this.cmd('CREATE_FILE', a.id, { name: 'rafua' });
    }
  }

  private async encryptedTarget(): Promise<void> {
    const lost = this.ownAssets().find((a) => a.condition === 'ENCRYPTED' && a.role === 'BUSINESS_PC');
    if (!lost) return;
    await this.cmd('DISABLE_NIC', lost.id, {});
    await this.cmd('CREATE_FILE', lost.id, { name: `tarde${this.counter++}` });
    const files = await this.client.call('GET', `/api/runs/${this.runId}/assets/${lost.id}/files`);
    this.ok(
      'ENCRYPTED_FILES_BLOCKED',
      files.status === 409,
      `Listagem de arquivos de host criptografado deu HTTP ${files.status}`,
      files.body.slice(0, 200),
    );
  }

  private async healthyContain(): Promise<void> {
    const pc = this.healthyPc();
    if (!pc) return;
    await this.cmd('DISABLE_NIC', pc.id, {});
    await this.cmd('FIREWALL_BLOCK', pc.id, { targetIp: pc.ip });
  }

  private async badNames(): Promise<void> {
    const pc = this.healthyPc();
    if (!pc) return;
    const invalid = [
      ' inicio',
      'fim ',
      'a/b',
      'a\\b',
      '..',
      '.',
      'CON',
      'x'.repeat(65),
      '\u0001ctrl',
      'tab\tnome',
      'C:\\caminho',
    ];
    for (const name of invalid) {
      const res = await this.cmd('CREATE_FILE', pc.id, { name }, { skipOracle: true });
      this.ok(
        'INVALID_NAME_REJECTED',
        res.status !== 500 && res.json?.result !== 'FILE_CREATED',
        `Nome invalido ${JSON.stringify(name)} nao foi recusado`,
        res.body.slice(0, 200),
      );
    }
    const empty = await this.cmd('CREATE_FILE', pc.id, { name: '' }, { skipOracle: true });
    this.ok('EMPTY_NAME_400', empty.status === 400, `Nome vazio deu HTTP ${empty.status}`, empty.body.slice(0, 200));
  }

  private async malformed(): Promise<void> {
    const cases: [string, string][] = [
      ['JSON quebrado', '{bad json'],
      ['corpo vazio', ''],
      ['lista no lugar do objeto', '[]'],
      ['string no lugar do objeto', '"oi"'],
      ['null', 'null'],
    ];
    const failing: string[] = [];
    for (const [label, raw] of cases) {
      const res = await this.client.call('POST', this.commandsUrl(), undefined, { raw });
      this.env.findings.checked('CHAOS_MALFORMED_BODY_4XX');
      if (!(res.status >= 400 && res.status < 500)) failing.push(`${label} -> HTTP ${res.status}`);
    }
    if (failing.length > 0) {
      this.env.findings.violation({
        id: 'CHAOS_MALFORMED_BODY_4XX',
        kind: 'defect',
        severity: 'media',
        title: '[CHAOS_MALFORMED_BODY_4XX] JSON malformado ou corpo vazio devolve HTTP 500 em vez de 400',
        detail: `${failing.join('; ')}. O tratador de erros (app.ts:88-98) so conhece HttpError e erros de validacao do schema; os erros de parse do Fastify (FST_ERR_CTP_*) caem em 500 e ainda poluem o log com "erro nao tratado".`,
        scenario: this.env.scenario,
        seed: `${this.world.seeds.A}|${this.world.seeds.B}`,
        atGameMs: this.world.gameTime(),
      });
    }
  }

  private async hugePayloads(): Promise<void> {
    const big = await this.cmd(
      'SUBMIT_DIAGNOSIS',
      null,
      {
        patientZeroAssetId: this.ownAssets().find((a) => a.role === 'BUSINESS_PC').id,
        vector: 'USB',
        evidenceIds: [],
        justification: 'x'.repeat(5000),
      },
      { skipOracle: true },
    );
    this.ok('HUGE_JUSTIFICATION_400', big.status === 400, `Justificativa de 5000 chars deu HTTP ${big.status}`, big.body.slice(0, 200));

    const manyEvidence = await this.cmd(
      'SUBMIT_DIAGNOSIS',
      null,
      {
        patientZeroAssetId: this.ownAssets().find((a) => a.role === 'BUSINESS_PC').id,
        vector: 'USB',
        evidenceIds: Array.from({ length: 51 }, () => randomUUID()),
        justification: 'ok',
      },
      { skipOracle: true },
    );
    this.ok('EVIDENCE_LIMIT_400', manyEvidence.status === 400, `51 evidencias deram HTTP ${manyEvidence.status}`, manyEvidence.body.slice(0, 200));

    const draft = await this.cmd(
      'SAVE_INVESTIGATION_DRAFT',
      null,
      { draft: { texto: 'y'.repeat(9000) } },
      { skipOracle: true },
    );
    this.ok('DRAFT_TOO_LARGE', draft.status === 400, `Rascunho de 9000 chars deu HTTP ${draft.status}`, draft.body.slice(0, 200));
  }

  private async noCsrf(): Promise<void> {
    const pc = this.healthyPc();
    if (!pc) return;
    const body = { commandId: randomUUID(), type: 'CREATE_FILE', assetId: pc.id, payload: { name: 'semcsrf' } };
    const without = await this.post(body, { noCsrf: true });
    this.ok('CSRF_REQUIRED', without.status === 403, `Comando sem CSRF deu HTTP ${without.status}`, without.body.slice(0, 200), 'critica');
    const wrong = await this.post({ ...body, commandId: randomUUID() }, { headers: { 'x-acme-csrf': 'token-errado' }, noCsrf: true });
    this.ok('CSRF_WRONG_TOKEN', wrong.status === 403, `CSRF errado deu HTTP ${wrong.status}`, wrong.body.slice(0, 200), 'critica');
    const noCookie = await this.post({ ...body, commandId: randomUUID() }, { noCookie: true });
    this.ok('NO_SESSION_REJECTED', noCookie.status === 401 || noCookie.status === 403, `Comando sem sessao deu HTTP ${noCookie.status}`, noCookie.body.slice(0, 200), 'critica');
    this.ok(
      'REJECTED_AUTH_NO_EFFECT',
      !this.world.handle.db
        .prepare("SELECT 1 FROM virtual_files WHERE asset_id = ? AND normalized_name = 'semcsrf'")
        .get(pc.id),
      'Comando sem CSRF/sessao criou arquivo mesmo assim',
      `host ${pc.code}`,
      'critica',
    );
  }

  /** Cria arquivos ate bater no limite de 50 por host (o 51o deve ser recusado). */
  private async fileLimit(): Promise<void> {
    const pc = this.healthyPc();
    if (!pc) return;
    let hitLimit = false;
    for (let i = 0; i < 70 && !hitLimit; i += 1) {
      const res = await this.cmd('CREATE_FILE', pc.id, { name: `lote${String(i).padStart(2, '0')}` });
      if (res.json?.result === 'REJECTED_FILE_LIMIT') hitLimit = true;
    }
    const total = (
      this.world.handle.db.prepare('SELECT COUNT(*) AS c FROM virtual_files WHERE asset_id = ?').get(pc.id) as any
    ).c;
    this.ok('FILE_LIMIT_ENFORCED', hitLimit && total === 50, `Limite de arquivos: recusou=${hitLimit}, total=${total}`, `host ${pc.code}`);
  }

  /** Dois colegas disparam o MESMO comando no mesmo instante: so um vale. */
  private async burst(): Promise<void> {
    const alert = this.ownAssets().find((a) => a.condition === 'ALERT');
    if (!alert) return;
    const wasScored = (
      this.world.handle.db
        .prepare(
          "SELECT COUNT(*) AS c FROM score_events WHERE run_id = ? AND asset_id = ? AND kind IN ('FIREWALL_CONTAINMENT','NIC_CONTAINMENT')",
        )
        .get(this.runId, alert.id) as any
    ).c;
    const scoreBefore = this.count('score_events');
    const mk = () => ({
      commandId: randomUUID(),
      type: 'FIREWALL_BLOCK',
      assetId: alert.id,
      payload: { targetIp: alert.ip },
    });
    const [r1, r2] = await Promise.all([
      this.client.call('POST', this.commandsUrl(), mk()),
      this.mate.call('POST', this.commandsUrl(), mk()),
    ]);
    const results = [r1.json?.result, r2.json?.result].sort();
    this.ok(
      'BURST_ONLY_ONE_WINS',
      results.filter((r) => r === 'CONTAINED').length === 1,
      'Rajada simultanea no mesmo alerta nao teve exatamente um vencedor',
      JSON.stringify(results),
      'critica',
    );
    this.ok(
      'BURST_SCORED_ONCE',
      this.count('score_events') - scoreBefore === (wasScored ? 0 : 1),
      'Rajada simultanea pontuou de forma inconsistente',
      `novos score_events=${this.count('score_events') - scoreBefore}`,
      'critica',
    );
  }

  private async wsFuzz(): Promise<void> {
    if (!this.client.wsOpen) return;
    const before = this.client.wsErrors.length;
    this.client.wsSendRaw('isto nao e json');
    this.client.wsSendRaw(JSON.stringify({ action: 'subscribe', runId: this.other.runId }));
    this.client.wsSendRaw(JSON.stringify({ action: 'subscribe', runId: this.runId, afterSequence: 0 }));
    this.client.wsSendRaw(JSON.stringify({ action: 'inexistente' }));
    await new Promise<void>((r) => setImmediate(r));
    await new Promise<void>((r) => setImmediate(r));
    const errors = this.client.wsErrors.slice(before).map((e: any) => e.error ?? e.action);
    this.ok('WS_BAD_JSON_ERROR', errors.includes('INVALID_MESSAGE'), 'WS nao respondeu INVALID_MESSAGE a JSON invalido', JSON.stringify(errors), 'media');
    this.ok(
      'WS_FOREIGN_SUBSCRIBE_DENIED',
      errors.some((e: string) => e === 'NOT_FOUND' || e === 'FORBIDDEN'),
      'WS aceitou assinar a run de outra equipe',
      JSON.stringify(errors),
      'critica',
    );
  }

  /** Com a partida pausada: nada de comando de jogo passa, leituras seguem. */
  private async whilePaused(): Promise<void> {
    const pc = this.ownAssets().find((a) => a.role === 'BUSINESS_PC');
    const res = await this.cmd('CREATE_FILE', pc.id, { name: `pausa${this.counter++}` });
    this.ok(
      'PAUSED_COMMAND_409',
      res.status === 409 && res.json?.code === 'MATCH_NOT_RUNNING',
      `Comando com a partida pausada deu HTTP ${res.status}`,
      res.body.slice(0, 200),
      'critica',
    );
    const snap = await this.client.call('GET', `/api/runs/${this.runId}/snapshot`);
    this.ok('PAUSED_SNAPSHOT_READABLE', snap.status === 200 && snap.json?.matchStatus === 'PAUSED', 'Snapshot pausado ilegivel ou sem matchStatus=PAUSED', snap.body.slice(0, 200));
  }
}
