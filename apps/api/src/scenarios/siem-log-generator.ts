/**
 * T070 — Gerador de eventos sinteticos do SIEM (FR-042 a FR-047).
 *
 * Funcao PURA e determinística: a mesma seed produz sempre o mesmo conjunto de
 * eventos. Nao toca banco, nao le relogio real — a persistencia acontece no
 * inicio da sessao (`match-start.ts`), dentro da transacao que cria a rodada.
 *
 * A cadeia causal obrigatoria (FR-045) tem seis elos:
 *   1. INITIAL_ACTION      acao inicial atribuida ao usuario do host de origem;
 *   2. ARTIFACT_EXECUTION  execucao do artefato, ligada por correlationId/hash;
 *   3. DISTRIBUTION        atividade de distribuicao partindo daquele host;
 *   4. MARKER_PROBE        consulta a C:\<marcador> com resultado de existencia;
 *   5. NO_DOCUMENT_CHANGE  ausencia de alteracao de documentos naquele host;
 *   6. PEER_ENCRYPTION     nos demais hosts, ausencia do marcador + criptografia.
 *
 * DECISAO DE DESIGN (FR-043): os elos 1 a 5 recebem `availableAtGameMs = 0` — as
 * pistas existem desde o inicio da rodada e nunca dependem de contencao. Apenas
 * o ruido de fundo e distribuido ao longo do tempo, para dar a sensacao de um
 * SIEM vivo.
 *
 * O elo 6 NAO e gerado na largada: ele nasce quando um host e de fato
 * criptografado (`buildPeerEncryptionLog`), com o horario real da criptografia.
 * Pre-gerar esses registros com o horario de cada ataque futuro entregaria a
 * ordem e o momento exatos dos ataques antes de acontecerem — e mostraria
 * "criptografia" em hosts que a equipe salvou.
 *
 * GUARDRAIL (FR-047): `chainLink` e metadado INTERNO usado para validar a
 * geracao nos testes. A coluna nao existe em `simulated_logs` e o DTO da rota
 * nunca o expoe — o cliente recebe apenas dados investigaveis.
 */
import { createHash } from 'node:crypto';
import type { AttackVector, LogSource } from '@acme/contracts';
import { seededRandom } from '../engine/attack-schedule.js';
import type { RoundCadence } from '../engine/state.js';
import {
  BACKGROUND_TEMPLATES,
  BENIGN_CHANNEL_TEMPLATES,
  VECTOR_TEMPLATES,
} from './vector-templates.js';

/** Os seis elos da cadeia causal exigida por FR-045. */
export const CHAIN_LINKS = [
  'INITIAL_ACTION',
  'ARTIFACT_EXECUTION',
  'DISTRIBUTION',
  'MARKER_PROBE',
  'NO_DOCUMENT_CHANGE',
  'PEER_ENCRYPTION',
] as const;
export type ChainLink = (typeof CHAIN_LINKS)[number];

/** Elos presentes na geracao inicial (o 6o nasce com a criptografia real). */
export const INITIAL_CHAIN_LINKS = CHAIN_LINKS.slice(0, 5) as readonly ChainLink[];

export interface GeneratorAssetRef {
  assetId: string;
  inventoryCode: string;
  role: string;
  hostname: string;
  ip: string;
  fictionalUser: string;
}

export interface GenerateSiemLogsInput {
  runId: string;
  seed: string;
  vector: AttackVector;
  patientZeroAssetId: string;
  /** Nome normalizado do marcador (ex.: `rafua`) — aparece como pista legitima. */
  protectionMarker: string;
  /** Ordem dos PCs vulneraveis, usada para escalonar a criptografia simulada. */
  targetOrder: readonly string[];
  assets: readonly GeneratorAssetRef[];
  cadence: RoundCadence;
}

/** Evento gerado, antes da persistencia. */
export interface GeneratedLog {
  logId: string;
  runId: string;
  assetId: string;
  timestampUtc: string;
  availableAtGameMs: number;
  source: LogSource;
  eventType: string;
  /** Resumo legivel exibido na tabela do SIEM. */
  summary: string;
  structured: Record<string, string>;
  searchText: string;
  /** Metadado INTERNO de validacao; nunca persistido nem serializado. */
  chainLink: ChainLink | null;
}

/** Base temporal ficticia: a janela anterior ao inicio da rodada (FR-042). */
const EPOCH_UTC = Date.UTC(2026, 2, 16, 11, 0, 0);
const PRE_WINDOW_MS = 45 * 60_000;

/** Id estavel derivado da seed — determinismo sem `randomUUID`. */
function stableId(seed: string, index: number): string {
  return createHash('sha256').update(`${seed}:log:${index}`).digest('hex').slice(0, 32);
}

function hashOf(seed: string, label: string): string {
  return createHash('sha256').update(`${seed}:${label}`).digest('hex').slice(0, 40);
}

interface Substitutions {
  user: string;
  host: string;
  ip: string;
  artifact: string;
  marker: string;
}

function fill(template: string, subs: Substitutions): string {
  return template
    .replace(/\{user\}/g, subs.user)
    .replace(/\{host\}/g, subs.host)
    .replace(/\{ip\}/g, subs.ip)
    .replace(/\{artifact\}/g, subs.artifact)
    .replace(/\{marker\}/g, subs.marker);
}

/**
 * Texto de busca: concatena resumo e valores estruturados, normalizado em
 * minusculas. A rota faz `LIKE` parametrizado sobre esta coluna (nunca SQL
 * livre nem regex arbitraria).
 */
function buildSearchText(summary: string, structured: Record<string, string>): string {
  return [summary, ...Object.values(structured)].join(' ').toLowerCase();
}

export function generateSiemLogs(input: GenerateSiemLogsInput): GeneratedLog[] {
  const template = VECTOR_TEMPLATES[input.vector];
  const assetById = new Map(input.assets.map((a) => [a.assetId, a]));
  const patientZero = assetById.get(input.patientZeroAssetId);
  if (!patientZero) {
    throw new Error('Paciente zero informado nao pertence ao inventario da rodada.');
  }

  const businessPcs = input.assets.filter((a) => a.role === 'BUSINESS_PC');
  const peers = businessPcs.filter((a) => a.assetId !== input.patientZeroAssetId);

  const rand = seededRandom(`${input.seed}:siem`);
  const artifactHash = hashOf(input.seed, 'artifact');
  const correlationId = hashOf(input.seed, 'correlation').slice(0, 16);
  const markerPath = `C:\\${input.protectionMarker.toUpperCase()}`;

  const out: GeneratedLog[] = [];
  let index = 0;

  /** Acrescenta um evento, atribuindo id estavel e texto de busca. */
  const push = (params: {
    asset: GeneratorAssetRef;
    offsetMs: number;
    availableAtGameMs: number;
    source: LogSource;
    eventType: string;
    summary: string;
    structured?: Record<string, string>;
    chainLink?: ChainLink | null;
  }): void => {
    const subs: Substitutions = {
      user: params.asset.fictionalUser,
      host: params.asset.hostname,
      ip: params.asset.ip,
      artifact: template.artifactName,
      marker: markerPath,
    };
    const summary = fill(params.summary, subs);
    const structured: Record<string, string> = { hostname: params.asset.hostname };
    for (const [key, value] of Object.entries(params.structured ?? {})) {
      structured[key] = fill(value, subs);
    }
    out.push({
      logId: stableId(input.seed, index),
      runId: input.runId,
      assetId: params.asset.assetId,
      timestampUtc: new Date(EPOCH_UTC + params.offsetMs).toISOString(),
      availableAtGameMs: params.availableAtGameMs,
      source: params.source,
      eventType: params.eventType,
      summary,
      structured,
      searchText: buildSearchText(summary, structured),
      chainLink: params.chainLink ?? null,
    });
    index += 1;
  };

  // ---------------------------------------------------------------------------
  // Elo 1 — acao inicial do usuario ficticio do host de origem.
  // Fica na janela ANTERIOR ao inicio da rodada: o comprometimento precede o
  // alerta, como em um incidente real.
  // ---------------------------------------------------------------------------
  const initialOffset = -PRE_WINDOW_MS + Math.floor(rand() * 5 * 60_000);
  push({
    asset: patientZero,
    offsetMs: initialOffset,
    availableAtGameMs: 0,
    source: template.initialAction.source,
    eventType: template.initialAction.eventType,
    summary: template.initialAction.summary,
    structured: {
      ...(template.initialAction.extra ?? {}),
      user: patientZero.fictionalUser,
      correlationId,
      sourceIp: patientZero.ip,
    },
    chainLink: 'INITIAL_ACTION',
  });

  // Eventos de apoio do mesmo canal: reforcam sem entregar a resposta.
  let corroborateOffset = initialOffset + 30_000;
  for (const corroborating of template.corroborating) {
    push({
      asset: patientZero,
      offsetMs: corroborateOffset,
      availableAtGameMs: 0,
      source: corroborating.source,
      eventType: corroborating.eventType,
      summary: corroborating.summary,
      structured: {
        ...(corroborating.extra ?? {}),
        user: patientZero.fictionalUser,
        correlationId,
        artifactHash,
      },
      chainLink: null,
    });
    corroborateOffset += 45_000;
  }

  // ---------------------------------------------------------------------------
  // Elo 2 — execucao do artefato, correlacionada por identificador comum.
  // ---------------------------------------------------------------------------
  const executionOffset = initialOffset + 4 * 60_000;
  push({
    asset: patientZero,
    offsetMs: executionOffset,
    availableAtGameMs: 0,
    source: 'ENDPOINT',
    eventType: 'PROCESS_CREATED',
    summary:
      'Processo {artifact} iniciado em {host} na sessao de {user} com processo pai ' +
      template.parentProcess,
    structured: {
      correlationId,
      artifactHash,
      processName: template.artifactName,
      parentProcess: template.parentProcess,
      user: patientZero.fictionalUser,
      integrityLevel: 'HIGH',
    },
    chainLink: 'ARTIFACT_EXECUTION',
  });

  push({
    asset: patientZero,
    offsetMs: executionOffset + 20_000,
    availableAtGameMs: 0,
    source: 'ENDPOINT',
    eventType: 'PERSISTENCE_KEY_WRITTEN',
    summary: 'Chave de execucao automatica criada por {artifact} em {host}',
    structured: { correlationId, artifactHash, processName: template.artifactName },
    chainLink: null,
  });

  // ---------------------------------------------------------------------------
  // Elo 3 — distribuicao partindo do host de origem para os demais hosts.
  // ---------------------------------------------------------------------------
  let spreadOffset = executionOffset + 90_000;
  for (const peer of peers) {
    push({
      asset: patientZero,
      offsetMs: spreadOffset,
      availableAtGameMs: 0,
      source: 'NETWORK',
      eventType: 'SMB_WRITE_TO_ADMIN_SHARE',
      summary: `Escrita remota de {artifact} em ${peer.hostname} originada de {host}`,
      structured: {
        correlationId,
        artifactHash,
        sourceIp: patientZero.ip,
        destinationIp: peer.ip,
        destinationHost: peer.hostname,
        protocol: 'SMB',
      },
      chainLink: 'DISTRIBUTION',
    });
    spreadOffset += 12_000;
  }

  // Confirmacao no firewall: mesmo IP de origem, muitos destinos internos.
  push({
    asset: patientZero,
    offsetMs: spreadOffset,
    availableAtGameMs: 0,
    source: 'FIREWALL',
    eventType: 'LATERAL_CONNECTION_BURST',
    summary: 'Rajada de conexoes internas em porta 445 originadas de {ip}',
    structured: {
      correlationId,
      sourceIp: patientZero.ip,
      destinationPort: '445',
      distinctDestinations: String(peers.length),
    },
    chainLink: 'DISTRIBUTION',
  });

  // ---------------------------------------------------------------------------
  // Elo 4 — consulta ao arquivo de protecao.
  // No host de origem o resultado e de EXISTENCIA; nos demais, de ausencia.
  // Esta e a pista intencional de FR-045 / secao 10.4: mencionar o caminho
  // consultado e legitimo; rotular o host como "paciente zero" nao seria.
  // ---------------------------------------------------------------------------
  const probeBase = executionOffset + 100_000;
  push({
    asset: patientZero,
    offsetMs: probeBase,
    availableAtGameMs: 0,
    source: 'ENDPOINT',
    eventType: 'FILE_EXISTENCE_CHECK',
    summary: `Processo {artifact} consultou ${markerPath} em {host}`,
    structured: {
      correlationId,
      artifactHash,
      processName: template.artifactName,
      queriedPath: markerPath,
      result: 'FOUND',
    },
    chainLink: 'MARKER_PROBE',
  });

  let peerProbeOffset = probeBase + 15_000;
  for (const peer of peers) {
    push({
      asset: peer,
      offsetMs: peerProbeOffset,
      availableAtGameMs: 0,
      source: 'ENDPOINT',
      eventType: 'FILE_EXISTENCE_CHECK',
      summary: `Processo {artifact} consultou ${markerPath} em {host}`,
      structured: {
        correlationId,
        artifactHash,
        processName: template.artifactName,
        queriedPath: markerPath,
        result: 'NOT_FOUND',
      },
      chainLink: 'MARKER_PROBE',
    });
    peerProbeOffset += 9_000;
  }

  // ---------------------------------------------------------------------------
  // Elo 5 — ausencia de alteracao de documentos no host de origem, apesar de
  // ter distribuido. E o contraste que fecha o raciocinio.
  // ---------------------------------------------------------------------------
  push({
    asset: patientZero,
    offsetMs: probeBase + 30_000,
    availableAtGameMs: 0,
    source: 'ENDPOINT',
    eventType: 'DOCUMENT_INTEGRITY_SCAN',
    summary:
      'Varredura de integridade em {host}: nenhuma alteracao de extensao ou conteudo em documentos',
    structured: {
      correlationId,
      modifiedDocuments: '0',
      renamedDocuments: '0',
      scanScope: 'C:\\Documentos',
    },
    chainLink: 'NO_DOCUMENT_CHANGE',
  });

  push({
    asset: patientZero,
    offsetMs: probeBase + 45_000,
    availableAtGameMs: 0,
    source: 'ENDPOINT',
    eventType: 'ARTIFACT_SELF_TERMINATED',
    summary: 'Processo {artifact} encerrou-se em {host} sem alterar documentos locais',
    structured: {
      correlationId,
      artifactHash,
      processName: template.artifactName,
      modifiedDocuments: '0',
    },
    chainLink: 'NO_DOCUMENT_CHANGE',
  });

  // ---------------------------------------------------------------------------
  // Ruido benigno OBRIGATORIO nos tres canais de vetor (FR-046).
  // Distribuido por vários hosts, inclusive o de origem: a mera presenca de um
  // canal nunca conclui o vetor.
  // ---------------------------------------------------------------------------
  const noiseHosts = businessPcs.length > 0 ? businessPcs : input.assets;
  let noiseOffset = -PRE_WINDOW_MS;

  // 3 passagens x 9 modelos = 27 eventos benignos, 9 por canal.
  for (let pass = 0; pass < 3; pass += 1) {
    for (const benign of BENIGN_CHANNEL_TEMPLATES) {
      const asset = noiseHosts[Math.floor(rand() * noiseHosts.length)] as GeneratorAssetRef;
      noiseOffset += 20_000 + Math.floor(rand() * 40_000);
      push({
        asset,
        offsetMs: noiseOffset,
        availableAtGameMs: Math.max(0, noiseOffset),
        source: benign.source,
        eventType: benign.eventType,
        summary: benign.summary,
        structured: { user: asset.fictionalUser, sourceIp: asset.ip },
        chainLink: null,
      });
    }
  }

  // ---------------------------------------------------------------------------
  // Ruido operacional de fundo, ate atingir a faixa de 250-400 eventos.
  // O alvo e fixo em 300 para que o VOLUME nao denuncie o vetor (FR-042).
  // ---------------------------------------------------------------------------
  const TARGET_TOTAL = 300;
  let backgroundOffset = -PRE_WINDOW_MS;
  while (out.length < TARGET_TOTAL) {
    const asset = input.assets[Math.floor(rand() * input.assets.length)] as GeneratorAssetRef;
    const background = BACKGROUND_TEMPLATES[
      Math.floor(rand() * BACKGROUND_TEMPLATES.length)
    ] as (typeof BACKGROUND_TEMPLATES)[number];
    backgroundOffset += 5_000 + Math.floor(rand() * 15_000);
    push({
      asset,
      offsetMs: backgroundOffset,
      availableAtGameMs: Math.max(0, backgroundOffset),
      source: background.source,
      eventType: background.eventType,
      summary: background.summary,
      structured: { user: asset.fictionalUser, sourceIp: asset.ip },
      chainLink: null,
    });
  }

  // Ordenacao temporal estavel: a rota pagina sobre esta ordem.
  out.sort((a, b) =>
    a.timestampUtc === b.timestampUtc
      ? a.logId < b.logId
        ? -1
        : 1
      : a.timestampUtc < b.timestampUtc
        ? -1
        : 1,
  );

  return out;
}

export interface PeerEncryptionInput {
  runId: string;
  seed: string;
  vector: AttackVector;
  /** Nome normalizado do marcador (ex.: `rafua`). */
  protectionMarker: string;
  asset: GeneratorAssetRef;
  /** Instante de jogo em que o host foi criptografado. */
  gameTimeMs: number;
}

/**
 * Elo 6 da cadeia: registro de renomeacao massiva no host que ACABOU de ser
 * criptografado. O horario e o da criptografia real e o registro so fica
 * disponivel a partir dele — nunca antecipa um ataque. Deterministico pela seed.
 */
export function buildPeerEncryptionLog(input: PeerEncryptionInput): GeneratedLog {
  const template = VECTOR_TEMPLATES[input.vector];
  const markerPath = `C:\\${input.protectionMarker.toUpperCase()}`;
  const subs: Substitutions = {
    user: input.asset.fictionalUser,
    host: input.asset.hostname,
    ip: input.asset.ip,
    artifact: template.artifactName,
    marker: markerPath,
  };

  const renamed = 120 + Math.floor(seededRandom(`${input.seed}:rename:${input.asset.inventoryCode}`)() * 400);
  const summary = fill(
    'Renomeacao massiva de documentos em {host} apos execucao de {artifact}; marcador ausente',
    subs,
  );
  const structured: Record<string, string> = {
    hostname: input.asset.hostname,
    correlationId: hashOf(input.seed, 'correlation').slice(0, 16),
    artifactHash: hashOf(input.seed, 'artifact'),
    processName: template.artifactName,
    renamedDocuments: String(renamed),
    queriedPath: markerPath,
    result: 'NOT_FOUND',
  };

  return {
    logId: createHash('sha256')
      .update(`${input.seed}:peer-encryption:${input.asset.inventoryCode}`)
      .digest('hex')
      .slice(0, 32),
    runId: input.runId,
    assetId: input.asset.assetId,
    timestampUtc: new Date(EPOCH_UTC + input.gameTimeMs).toISOString(),
    availableAtGameMs: input.gameTimeMs,
    source: 'ENDPOINT',
    eventType: 'MASS_FILE_RENAME',
    summary,
    structured,
    searchText: buildSearchText(summary, structured),
    chainLink: 'PEER_ENCRYPTION',
  };
}
