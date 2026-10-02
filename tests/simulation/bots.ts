/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * Os "jogadores" da simulacao.
 *
 * Cada bot reage aos eventos que recebe por WebSocket (como a UI real, que
 * relê o snapshot a cada evento) com um atraso humano sorteado de uma seed, e
 * age pela API HTTP. Quem investiga o faz pelos mesmos endpoints de logs que um
 * jogador usaria — nunca le o gabarito do banco.
 */
import { randomUUID } from 'node:crypto';
import { seededRandom } from '../../apps/api/src/engine/attack-schedule.js';
import type { CallResult, Client, WsEvent } from './client.js';
import type { Findings } from './findings.js';
import {
  expectedForAssetCommand,
  expectedForDiagnosis,
  type CommandType,
  type Expectation,
} from './oracle.js';
import type { Team, World } from './world.js';

export interface Task {
  atWall: number;
  label: string;
  seq: number;
  fn: () => Promise<void>;
}

/** Conhecimento compartilhado da equipe (o "chat" entre analista e protetor). */
export class TeamBrain {
  patientZeroAssetId?: string;
  vector?: string;
  marker?: string;
  /** Instante (relogio de parede) a partir do qual os colegas "ficaram sabendo". */
  sharedAtWall?: number;
  inferenceFailed = false;
  evidenceIds: string[] = [];
}

export interface BotEnv {
  world: World;
  findings: Findings;
  scenario: string;
  brain: TeamBrain;
  rng: () => number;
}

export function makeRng(seed: string, label: string): () => number {
  return seededRandom(`${seed}:bot:${label}`);
}

let taskSeq = 0;

export abstract class Bot {
  readonly tasks: Task[] = [];
  eventCursor = 0;
  snapshot: any = null;
  /** Cursor com que o socket foi assinado (para a checagem de paridade). */
  wsAfter = 0;
  finished = false;

  constructor(
    protected readonly env: BotEnv,
    readonly client: Client,
    readonly team: Team,
    readonly persona: string,
  ) {}

  get world(): World {
    return this.env.world;
  }
  get runId(): string {
    return this.team.runId;
  }
  get label(): string {
    return this.client.label;
  }

  protected rnd(lo: number, hi: number): number {
    return Math.floor(lo + this.env.rng() * (hi - lo + 1));
  }

  schedule(atWall: number, label: string, fn: () => Promise<void>): void {
    this.tasks.push({ atWall, label, seq: taskSeq++, fn });
  }

  nextAt(): number | null {
    let min: number | null = null;
    for (const t of this.tasks) if (min === null || t.atWall < min) min = t.atWall;
    return min;
  }

  /** Executa as tarefas vencidas, em ordem; falhas do bot viram achados do harness. */
  async runDue(now: number): Promise<void> {
    for (;;) {
      const due = this.tasks
        .filter((t) => t.atWall <= now)
        .sort((a, b) => a.atWall - b.atWall || a.seq - b.seq)[0];
      if (!due) return;
      this.tasks.splice(this.tasks.indexOf(due), 1);
      try {
        await due.fn();
      } catch (error) {
        this.env.findings.violation({
          id: `HARNESS_BOT:${this.label}:${due.label}`,
          kind: 'harness',
          severity: 'info',
          title: `Falha do bot ${this.label} na tarefa "${due.label}"`,
          detail: error instanceof Error ? (error.stack ?? error.message) : String(error),
          scenario: this.env.scenario,
          seed: `${this.world.seeds.A}|${this.world.seeds.B}`,
          atGameMs: this.world.gameTime(),
        });
      }
    }
  }

  async start(): Promise<void> {
    await this.refresh();
    await this.client.openWs(this.runId, 0);
    this.wsAfter = 0;
  }

  /** Reconecta o WebSocket a partir do ultimo evento visto (como o cliente real). */
  async reconnect(): Promise<void> {
    await this.client.openWs(this.runId, this.client.lastSequence);
  }

  async refresh(): Promise<any> {
    const res = await this.client.call('GET', `/api/runs/${this.runId}/snapshot`);
    if (res.status === 200) this.snapshot = res.json;
    return res;
  }

  assetByCode(code: string): any {
    return this.snapshot?.assets?.find((a: any) => a.inventoryCode === code);
  }

  /** Entrega ao bot os eventos novos recebidos pelo WS. */
  pump(): void {
    const events = this.client.events;
    while (this.eventCursor < events.length) {
      const ev = events[this.eventCursor++]!;
      this.onEvent(ev);
    }
  }

  protected abstract onEvent(ev: WsEvent): void;

  // ------------------------------------------------------------------ comandos

  /**
   * Envia um comando da run e confere o resultado contra o oraculo (calculado do
   * banco imediatamente antes). Divergencia vira achado.
   */
  async cmd(
    type: CommandType,
    assetId: string | null,
    payload: any,
    opts: { expectedAssetRevision?: number; commandId?: string; skipOracle?: boolean } = {},
  ): Promise<CallResult> {
    const body: any = { commandId: opts.commandId ?? randomUUID(), type, payload };
    if (assetId) body.assetId = assetId;
    if (opts.expectedAssetRevision !== undefined) {
      body.expectedAssetRevision = opts.expectedAssetRevision;
    }

    let expectation: Expectation | undefined;
    if (!opts.skipOracle) {
      if (type === 'FIREWALL_BLOCK' || type === 'DISABLE_NIC' || type === 'CREATE_FILE') {
        expectation = expectedForAssetCommand(this.world, this.runId, {
          type,
          assetId: assetId!,
          payload,
          ...(opts.expectedAssetRevision !== undefined
            ? { expectedAssetRevision: opts.expectedAssetRevision }
            : {}),
        });
      } else if (type === 'SUBMIT_DIAGNOSIS') {
        expectation = expectedForDiagnosis(this.world, this.runId, payload);
      }
    }

    const gameTimeBefore = this.world.gameTime();
    const res = await this.client.call('POST', `/api/runs/${this.runId}/commands`, body);
    const got = res.status === 200 ? (res.json?.result as string) : `HTTP ${res.status}`;
    this.env.findings.stat('comandos', `${type} -> ${got}`);

    if (expectation) {
      const ok =
        res.status === expectation.status &&
        (expectation.result ? res.json?.result === expectation.result : true) &&
        (expectation.code ? res.json?.code === expectation.code : true);
      this.env.findings.checked('ORACLE_COMMAND_RESULT');
      if (!ok) {
        this.env.findings.violation({
          id: `ORACLE_COMMAND_RESULT:${type}:${expectation.result ?? expectation.code}:${got}`,
          kind: 'defect',
          severity: 'alta',
          title: `[ORACLE_COMMAND_RESULT] ${type} devolveu algo diferente do esperado`,
          detail: `esperado ${expectation.result ?? expectation.code} (HTTP ${expectation.status}), recebido ${got}`,
          scenario: this.env.scenario,
          seed: `${this.world.seeds.A}|${this.world.seeds.B}`,
          atGameMs: gameTimeBefore,
          evidence: { bot: this.label, type, assetId, payload, response: res.json },
        });
      }
    }
    return res;
  }

  /** Atraso humano de reacao, em ms. */
  protected reaction(range: [number, number]): number {
    return this.rnd(range[0], range[1]);
  }
}

// ---------------------------------------------------------------------------
// Contencao (firewall / placa de rede)
// ---------------------------------------------------------------------------

export class ContainerBot extends Bot {
  constructor(
    env: BotEnv,
    client: Client,
    team: Team,
    private readonly method: 'FIREWALL' | 'NIC',
    private readonly reactionMs: [number, number],
    private readonly mistakeRate = 0.05,
  ) {
    super(env, client, team, method === 'FIREWALL' ? 'firewall' : 'nic');
  }

  protected onEvent(ev: WsEvent): void {
    if (ev.type === 'RUN_ENDED') this.finished = true;
    if (ev.type !== 'ASSET_ALERT_STARTED') return;
    const assetId: string = ev.payload.assetId;
    this.schedule(this.world.now() + this.reaction(this.reactionMs), `conter ${assetId}`, () =>
      this.contain(assetId),
    );
  }

  private async contain(assetId: string, attempt = 0): Promise<void> {
    if (this.finished) return;
    await this.refresh();
    const asset = this.snapshot.assets.find((a: any) => a.assetId === assetId);
    if (!asset) return;
    // Um humano so age se ainda ve o alerta; as vezes clica mesmo assim (duplo clique).
    const doubleClick = this.env.rng() < 0.12;
    if (asset.condition !== 'ALERT' && !doubleClick) {
      this.env.findings.stat('bots', `${this.label}: alvo ja resolvido, nao agiu`);
      return;
    }

    const useRevision = this.env.rng() < 0.5;
    const typo = this.method === 'FIREWALL' && this.env.rng() < this.mistakeRate;
    const send = async (a: any, wrongIp: boolean): Promise<CallResult> =>
      this.method === 'FIREWALL'
        ? this.cmd(
            'FIREWALL_BLOCK',
            a.assetId,
            { targetIp: wrongIp ? '10.10.10.99' : a.ip },
            useRevision ? { expectedAssetRevision: a.revision } : {},
          )
        : this.cmd('DISABLE_NIC', a.assetId, {}, useRevision ? { expectedAssetRevision: a.revision } : {});

    let res = await send(asset, typo);
    // Partida pausada (409): o humano tenta de novo em alguns segundos.
    if (res.status === 409 && res.json?.code === 'MATCH_NOT_RUNNING' && attempt < 30) {
      this.schedule(this.world.now() + 3_000, `conter ${assetId} (nova tentativa)`, () =>
        this.contain(assetId, attempt + 1),
      );
      return;
    }
    const result = res.json?.result;
    if (result === 'REJECTED_TARGET_IP_MISMATCH' || result === 'REJECTED_STALE_REVISION') {
      // O humano corrige o erro e tenta de novo, com tempo para isso.
      await this.refresh();
      const fresh = this.snapshot.assets.find((a: any) => a.assetId === assetId);
      if (fresh?.condition === 'ALERT') res = await send(fresh, false);
    }
  }
}

// ---------------------------------------------------------------------------
// Analistas (SIEM + diagnostico)
// ---------------------------------------------------------------------------

/** Mapeia o artefato inicial do paciente zero para o vetor (conhecimento de treino). */
function vectorFromProcess(processName: string, parent: string): string | null {
  const name = processName.toLowerCase();
  if (parent.toLowerCase() === 'excel.exe' || name.endsWith('.xlsm')) return 'PHISHING';
  if (name.endsWith('.scr') || parent.toLowerCase() === 'explorer.exe') return 'USB';
  if (parent.toLowerCase() === 'chrome.exe' || name.includes('instalador')) return 'PIRATED_SOFTWARE';
  return null;
}

const ALL_VECTORS = ['PHISHING', 'USB', 'PIRATED_SOFTWARE'];

export class AnalystBot extends Bot {
  constructor(
    env: BotEnv,
    client: Client,
    team: Team,
    private readonly mode: 'smart' | 'unlucky',
    /** Quantas respostas ERRADAS o analista "sem sorte" envia (2 ou 3). */
    private readonly wrongAnswers = 3,
  ) {
    super(env, client, team, mode === 'smart' ? 'analista' : 'analista-sem-sorte');
  }

  protected onEvent(ev: WsEvent): void {
    if (ev.type === 'RUN_ENDED') this.finished = true;
  }

  /** Agenda a linha do tempo do analista a partir do inicio da partida. */
  plan(): void {
    const t0 = this.world.startedAtWall;
    if (this.mode === 'smart') {
      this.schedule(t0 + 60_000, 'investigar SIEM', () => this.investigate());
      this.schedule(t0 + 180_000, 'diagnostico errado', () => this.submitWrong('primeiro palpite'));
      // Dentro dos 60 s de espera: precisa ser recusado sem gastar tentativa.
      this.schedule(t0 + 200_000, 'diagnostico no cooldown', () => this.submitWrong('impaciente'));
      this.schedule(t0 + 250_000, 'diagnostico correto', () => this.submitCorrect());
    } else {
      this.schedule(t0 + 90_000, 'ler logs sem rumo', () => this.skim());
      const times = [300_000, 360_000, 425_000];
      for (let i = 0; i < this.wrongAnswers; i += 1) {
        this.schedule(t0 + times[i]!, `diagnostico errado #${i + 1}`, () =>
          this.submitWrong(`palpite ${i + 1}`),
        );
        // Tentativa apressada logo apos cada erro: deve cair no cooldown.
        this.schedule(t0 + times[i]! + 15_000, `apressado apos erro #${i + 1}`, () =>
          this.submitWrong('apressado'),
        );
      }
      if (this.wrongAnswers >= 3) {
        this.schedule(t0 + 520_000, 'quarta tentativa (limite)', () => this.submitWrong('mais um'));
      }
    }
  }

  private async logs(query: string): Promise<any[]> {
    const res = await this.client.call('GET', `/api/runs/${this.runId}/logs?${query}`);
    this.env.findings.checked('SIEM_LOGS_OK');
    if (res.status !== 200) {
      this.env.findings.violation({
        id: `SIEM_LOGS_FAIL:${res.status}`,
        kind: 'defect',
        severity: 'alta',
        title: `GET logs devolveu HTTP ${res.status}`,
        detail: res.body.slice(0, 200),
        scenario: this.env.scenario,
        seed: `${this.world.seeds.A}|${this.world.seeds.B}`,
        atGameMs: this.world.gameTime(),
      });
      return [];
    }
    return res.json.rows as any[];
  }

  /** Le o SIEM como um analista de verdade e deduz paciente zero, vetor e marcador. */
  private async investigate(): Promise<void> {
    // Varredura geral (6 paginas de 50): ruido que o analista atravessa.
    for (let page = 1; page <= 6; page += 1) await this.logs(`page=${page}`);

    const checks = await this.logs('eventType=FILE_EXISTENCE_CHECK');
    const found = checks.find((r) => r.structured?.result === 'FOUND');
    if (!found) {
      this.env.brain.inferenceFailed = true;
      this.env.findings.violation({
        id: 'SIEM_NOT_SOLVABLE_FROM_PLAYER_ENDPOINTS',
        kind: 'defect',
        severity: 'alta',
        title: 'A investigacao nao pode ser resolvida so com os logs entregues ao jogador',
        detail: 'Nenhuma linha FILE_EXISTENCE_CHECK com result=FOUND identifica o paciente zero.',
        scenario: this.env.scenario,
        seed: `${this.world.seeds.A}|${this.world.seeds.B}`,
        atGameMs: this.world.gameTime(),
      });
      return;
    }
    const brain = this.env.brain;
    brain.patientZeroAssetId = found.assetId;
    const queried: string = String(found.structured?.queriedPath ?? '');
    brain.marker = queried.split('\\').pop()!.trim().toLowerCase();
    brain.evidenceIds.push(found.logId);

    const created = await this.logs('eventType=PROCESS_CREATED');
    const proc = created.find((r) => r.assetId === found.assetId) ?? created[0];
    if (proc) {
      brain.vector =
        vectorFromProcess(
          String(proc.structured?.processName ?? ''),
          String(proc.structured?.parentProcess ?? ''),
        ) ?? undefined;
      brain.evidenceIds.push(proc.logId);
    }

    await this.cmd(
      'SAVE_INVESTIGATION_DRAFT',
      null,
      {
        draft: {
          notas: 'Paciente zero consultou o diretorio de protecao; processo suspeito no mesmo host.',
          suspeito: found.hostname,
        },
      },
      { skipOracle: true },
    );
    this.env.findings.stat('investigacao', brain.vector ? 'vetor deduzido' : 'vetor NAO deduzido');
  }

  private async skim(): Promise<void> {
    await this.logs('page=1');
    await this.logs('source=MAIL');
    await this.logs('text=backup');
  }

  private async pickWrongAnswer(): Promise<{ patientZeroAssetId: string; vector: string }> {
    await this.refresh();
    const truthPz = this.world.truth(this.runId).patientZeroAssetId; // so para ERRAR de proposito
    const truthVector = this.world.truth(this.runId).vector;
    const pcs = this.snapshot.assets.filter((a: any) => a.role === 'BUSINESS_PC');
    const otherPc = pcs.find((a: any) => a.assetId !== truthPz)!;
    const otherVector = ALL_VECTORS.find((v) => v !== truthVector)!;
    // Erra um, outro ou ambos, para exercitar respostas parcialmente certas.
    const pick = this.rnd(0, 2);
    return {
      patientZeroAssetId: pick === 1 ? truthPz : otherPc.assetId,
      vector: pick === 0 ? truthVector : otherVector,
    };
  }

  private async submitWrong(why: string): Promise<void> {
    if (this.finished) return;
    const answer = await this.pickWrongAnswer();
    const res = await this.cmd('SUBMIT_DIAGNOSIS', null, {
      ...answer,
      evidenceIds: [],
      justification: `Hipotese (${why}).`,
      fictionalUser: 'desconhecido',
    });
    this.env.findings.stat('diagnostico', `${why}: ${res.json?.result ?? res.status}`);
  }

  private async submitCorrect(attempt = 0): Promise<void> {
    if (this.finished) return;
    const brain = this.env.brain;
    if (!brain.patientZeroAssetId || !brain.vector) {
      this.env.findings.stat('diagnostico', 'analista nao tinha resposta');
      return;
    }
    const res = await this.cmd('SUBMIT_DIAGNOSIS', null, {
      patientZeroAssetId: brain.patientZeroAssetId,
      vector: brain.vector,
      evidenceIds: brain.evidenceIds.slice(0, 3),
      justification: 'FILE_EXISTENCE_CHECK encontrou o diretorio apenas no paciente zero; processo suspeito no mesmo host.',
      fictionalUser: 'usuario do paciente zero',
    });
    this.env.findings.stat('diagnostico', `correto: ${res.json?.result ?? res.status}`);
    // Ainda no cooldown (ou partida pausada): um humano espera e tenta de novo.
    const notYet = res.json?.result === 'REJECTED_COOLDOWN' || res.status === 409;
    if (notYet && attempt < 30) {
      this.schedule(this.world.now() + 10_000, 'diagnostico correto (nova tentativa)', () =>
        this.submitCorrect(attempt + 1),
      );
      return;
    }
    if (res.json?.result === 'DIAGNOSIS_CORRECT') {
      // O achado so chega aos colegas depois de alguns segundos de conversa.
      brain.sharedAtWall = this.world.now() + this.rnd(8_000, 20_000);
    }
  }
}

// ---------------------------------------------------------------------------
// Protetor (cria o marcador nos hosts)
// ---------------------------------------------------------------------------

export class ProtectorBot extends Bot {
  private warmedUp = false;
  /** Fila de hosts a proteger; um por vez, com pausa humana entre eles. */
  private queue: string[] = [];
  /**
   * Hosts em que a equipe JA criou o arquivo. O snapshot nao diz quem esta
   * protegido (nem poderia: entregaria o gabarito), entao o time se organiza
   * por conta propria, como faria uma equipe de verdade.
   */
  private readonly done = new Set<string>();

  constructor(env: BotEnv, client: Client, team: Team) {
    super(env, client, team, 'protetor');
  }

  protected onEvent(ev: WsEvent): void {
    if (ev.type === 'RUN_ENDED') this.finished = true;
  }

  plan(): void {
    this.schedule(this.world.startedAtWall + 5_000, 'proteger', () => this.step());
  }

  private ready(): boolean {
    const brain = this.env.brain;
    return !!brain.marker && brain.sharedAtWall !== undefined && this.world.now() >= brain.sharedAtWall;
  }

  private async step(): Promise<void> {
    if (this.finished) return;
    let next = this.world.now() + 5_000;

    if (this.ready()) {
      if (this.queue.length === 0) await this.buildQueue();
      const assetId = this.queue.shift();
      if (assetId) {
        await this.protect(assetId);
        // O humano leva alguns segundos entre um host e o proximo.
        next = this.world.now() + this.rnd(1_500, 3_000);
      }
    }
    this.schedule(next, 'proteger', () => this.step());
  }

  /** Reconfere o snapshot: hosts de negocio vivos e ainda sem protecao. */
  private async buildQueue(): Promise<void> {
    await this.refresh();
    const targets = (this.snapshot.assets as any[])
      .filter(
        (a) =>
          (a.role === 'BUSINESS_PC' || a.role === 'ERP') &&
          a.condition !== 'ENCRYPTED' &&
          !this.done.has(a.assetId),
      )
      // Quem esta em alerta primeiro.
      .sort((a, b) => (b.condition === 'ALERT' ? 1 : 0) - (a.condition === 'ALERT' ? 1 : 0));
    this.queue = targets.map((a) => a.assetId);
  }

  private async protect(assetId: string): Promise<void> {
    const marker = this.env.brain.marker!;
    if (!this.warmedUp) {
      this.warmedUp = true;
      // Tentativas de quem ainda nao tem certeza do formato do nome.
      for (const name of [`${marker} `, `${marker.slice(0, 2)}/${marker.slice(2)}`, '..']) {
        await this.cmd('CREATE_FILE', assetId, { name });
      }
      // Valido, mas NAO e o marcador (extensao): cria arquivo comum, sem protecao.
      await this.cmd('CREATE_FILE', assetId, { name: `${marker}.txt` });
    }
    const display = this.env.rng() < 0.4 ? marker.toUpperCase() : marker;
    const res = await this.cmd('CREATE_FILE', assetId, { name: display });
    if (res.json?.result === 'FILE_CREATED') this.done.add(assetId);
  }
}
