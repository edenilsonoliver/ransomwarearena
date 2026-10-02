/**
 * T067 — Geracao da cadeia causal por vetor (FR-042, FR-045, FR-046, FR-047).
 *
 * O gerador e uma funcao PURA de (cenario privado, inventario, cadencia): a
 * mesma seed sempre produz o mesmo conjunto de eventos. Estes testes rodam sem
 * banco e sem relogio real.
 *
 * O que e verificado, para CADA um dos tres vetores:
 *  - volume entre 250 e 400 eventos (FR-042);
 *  - os cinco primeiros elos da cadeia causal existem na largada (FR-045); o 6o
 *    (criptografia dos pares) nasce com a criptografia real e nunca antecipa a
 *    agenda de ataques;
 *  - a cadeia e UNICA: nenhum outro host tem elo de intrusao igualmente
 *    plausivel (FR-045);
 *  - os tres canais de vetor tem ruido benigno (FR-046);
 *  - nenhum campo revela o gabarito (FR-047).
 */
import { describe, expect, it } from 'vitest';
import { ATTACK_VECTORS, LOG_SOURCES, type AttackVector } from '@acme/contracts';
import {
  buildPeerEncryptionLog,
  generateSiemLogs,
  INITIAL_CHAIN_LINKS,
} from '../../../apps/api/src/scenarios/siem-log-generator.js';
import { VECTOR_TEMPLATES } from '../../../apps/api/src/scenarios/vector-templates.js';
import { OFFICE_INVENTORY } from '../../../apps/api/src/scenarios/inventory.js';
import { DEFAULT_CADENCE } from '../../../apps/api/src/engine/state.js';
import { PROTECTION_MARKER_V1 } from '../../../apps/api/src/scenarios/private-scenario.js';

const RUN_ID = 'run-siem-1';

/** Refs de ativo no formato que o gerador espera, derivadas do inventario real. */
function assetRefs() {
  return OFFICE_INVENTORY.map((e) => ({
    assetId: `asset-${e.inventoryCode}`,
    inventoryCode: e.inventoryCode,
    role: e.role as string,
    hostname: e.hostname,
    ip: e.ip,
    fictionalUser: e.fictionalUser,
  }));
}

function generateFor(vector: AttackVector, patientZeroCode = 'CTB-01', seed = 'seed-fixa-1') {
  const assets = assetRefs();
  const patientZero = assets.find((a) => a.inventoryCode === patientZeroCode)!;
  const others = assets
    .filter((a) => a.role === 'BUSINESS_PC' && a.assetId !== patientZero.assetId)
    .map((a) => a.assetId);
  return {
    assets,
    patientZero,
    logs: generateSiemLogs({
      runId: RUN_ID,
      seed,
      vector,
      patientZeroAssetId: patientZero.assetId,
      protectionMarker: PROTECTION_MARKER_V1,
      targetOrder: others,
      assets,
      cadence: { ...DEFAULT_CADENCE },
    }),
  };
}

describe('gerador de eventos do SIEM — volume e ruido (FR-042, FR-046)', () => {
  for (const vector of ATTACK_VECTORS) {
    it(`gera entre 250 e 400 eventos para o vetor ${vector}`, () => {
      const { logs } = generateFor(vector);
      expect(logs.length).toBeGreaterThanOrEqual(250);
      expect(logs.length).toBeLessThanOrEqual(400);
    });

    it(`inclui eventos benignos dos tres canais de vetor para ${vector}`, () => {
      const { logs } = generateFor(vector);
      // A mera presenca de um canal nao pode indicar o vetor correto: os tres
      // canais (e-mail, dispositivo removivel, instalacao de software) precisam
      // de trafego benigno em TODA rodada.
      for (const channel of ['MAIL', 'USB', 'BROWSER'] as const) {
        const benign = logs.filter((l) => l.source === channel && !l.chainLink);
        expect(benign.length, `canal ${channel} sem ruido benigno`).toBeGreaterThan(0);
      }
    });

    it(`usa apenas fontes validas e cobre varias fontes para ${vector}`, () => {
      const { logs } = generateFor(vector);
      const sources = new Set(logs.map((l) => l.source));
      for (const s of sources) expect(LOG_SOURCES).toContain(s);
      // Evidencias de "fontes diferentes" (FR-048) exigem diversidade real.
      expect(sources.size).toBeGreaterThanOrEqual(4);
    });
  }

  it('o volume de ruido e equivalente entre os tres vetores (FR-042)', () => {
    const counts = ATTACK_VECTORS.map((v) => generateFor(v).logs.length);
    const spread = Math.max(...counts) - Math.min(...counts);
    // Equivalencia de volume: a contagem nao pode "vazar" o vetor sorteado.
    expect(spread).toBeLessThanOrEqual(30);
  });
});

describe('cadeia causal comprovavel e unica (FR-045)', () => {
  for (const vector of ATTACK_VECTORS) {
    it(`os cinco elos iniciais existem na largada para ${vector}`, () => {
      const { logs } = generateFor(vector);
      for (const link of INITIAL_CHAIN_LINKS) {
        const found = logs.filter((l) => l.chainLink === link);
        expect(found.length, `elo ${link} ausente`).toBeGreaterThan(0);
      }
    });

    it(`a largada NAO traz registros de criptografia nem o horario dos ataques para ${vector}`, () => {
      const { logs, assets } = generateFor(vector);
      // Nenhum registro de criptografia dos pares antes de ela acontecer...
      expect(logs.filter((l) => l.eventType === 'MASS_FILE_RENAME')).toHaveLength(0);
      expect(logs.filter((l) => l.chainLink === 'PEER_ENCRYPTION')).toHaveLength(0);
      // ... e nenhum timestamp coincide com a agenda de ataques planejada.
      const epoch = Date.UTC(2026, 2, 16, 11, 0, 0);
      const planned = new Set(
        Array.from(
          { length: assets.filter((a) => a.role === 'BUSINESS_PC').length - 1 },
          (_, i) =>
            epoch + DEFAULT_CADENCE.firstAlertMs + i * DEFAULT_CADENCE.alertIntervalMs,
        ),
      );
      expect(logs.filter((l) => planned.has(Date.parse(l.timestampUtc)))).toHaveLength(0);
    });

    it(`o registro de criptografia nasce com o host, no horario real, para ${vector}`, () => {
      const { patientZero, assets } = generateFor(vector, 'CTB-01', 'seed-fixa-1');
      const peer = assets.find((a) => a.inventoryCode === 'FIN-02')!;
      const input = {
        runId: RUN_ID,
        seed: 'seed-fixa-1',
        vector,
        protectionMarker: PROTECTION_MARKER_V1,
        asset: peer,
        gameTimeMs: 123_456,
      };
      const log = buildPeerEncryptionLog(input);
      expect(log.chainLink).toBe('PEER_ENCRYPTION');
      expect(log.assetId).toBe(peer.assetId);
      expect(log.assetId).not.toBe(patientZero.assetId);
      expect(log.eventType).toBe('MASS_FILE_RENAME');
      // Horario e disponibilidade = instante da criptografia (nunca no futuro).
      expect(log.availableAtGameMs).toBe(123_456);
      expect(Date.parse(log.timestampUtc)).toBe(Date.UTC(2026, 2, 16, 11, 0, 0) + 123_456);
      // Deterministico para a mesma seed/host; muda com o host.
      expect(JSON.stringify(buildPeerEncryptionLog(input))).toBe(JSON.stringify(log));
      const other = buildPeerEncryptionLog({
        ...input,
        asset: assets.find((a) => a.inventoryCode === 'RH-01')!,
      });
      expect(other.logId).not.toBe(log.logId);
      // Sem campo de gabarito.
      expect(JSON.stringify(log.structured)).not.toMatch(/patient|paciente|vector/i);
    });

    it(`a acao inicial pertence ao usuario ficticio do paciente zero para ${vector}`, () => {
      const { logs, patientZero } = generateFor(vector);
      const initial = logs.filter((l) => l.chainLink === 'INITIAL_ACTION');
      expect(initial.length).toBeGreaterThan(0);
      for (const log of initial) {
        expect(log.assetId).toBe(patientZero.assetId);
        expect(log.searchText).toContain(patientZero.fictionalUser);
      }
    });

    it(`a execucao do artefato correlaciona por hash/processo com a acao inicial para ${vector}`, () => {
      const { logs } = generateFor(vector);
      const initial = logs.find((l) => l.chainLink === 'INITIAL_ACTION')!;
      const execution = logs.find((l) => l.chainLink === 'ARTIFACT_EXECUTION')!;
      // Correlacao por identificador comum, nao por rotulo de gabarito.
      expect(execution.structured['correlationId']).toBe(initial.structured['correlationId']);
      expect(typeof execution.structured['artifactHash']).toBe('string');
    });

    it(`a distribuicao parte do host do paciente zero para ${vector}`, () => {
      const { logs, patientZero } = generateFor(vector);
      const spread = logs.filter((l) => l.chainLink === 'DISTRIBUTION');
      expect(spread.length).toBeGreaterThan(0);
      for (const log of spread) {
        expect(log.structured['sourceIp']).toBe(patientZero.ip);
      }
    });

    it(`a consulta ao marcador registra existencia no paciente zero para ${vector}`, () => {
      const { logs, patientZero } = generateFor(vector);
      const probes = logs.filter((l) => l.chainLink === 'MARKER_PROBE');
      const atPatientZero = probes.filter((l) => l.assetId === patientZero.assetId);
      expect(atPatientZero.length).toBeGreaterThan(0);
      // A pista legitima menciona o caminho consultado (FR-045 / secao 10.4).
      expect(atPatientZero.some((l) => l.searchText.includes('rafua'))).toBe(true);
      expect(atPatientZero.some((l) => l.structured['result'] === 'FOUND')).toBe(true);
    });

    it(`o paciente zero nao tem alteracao de documentos apesar da distribuicao para ${vector}`, () => {
      const { logs, patientZero } = generateFor(vector);
      const noChange = logs.filter((l) => l.chainLink === 'NO_DOCUMENT_CHANGE');
      expect(noChange.length).toBeGreaterThan(0);
      for (const log of noChange) expect(log.assetId).toBe(patientZero.assetId);
      // Nenhum evento de criptografia simulada recai sobre o paciente zero.
      const encryptedAtPz = logs.filter(
        (l) => l.chainLink === 'PEER_ENCRYPTION' && l.assetId === patientZero.assetId,
      );
      expect(encryptedAtPz).toHaveLength(0);
    });

    it(`os demais hosts mostram ausencia do marcador na consulta ao diretorio para ${vector}`, () => {
      const { logs, patientZero } = generateFor(vector);
      const absent = logs.filter(
        (l) => l.chainLink === 'MARKER_PROBE' && l.structured['result'] === 'NOT_FOUND',
      );
      expect(absent.length).toBeGreaterThan(0);
      for (const log of absent) expect(log.assetId).not.toBe(patientZero.assetId);
    });

    it(`nenhum host alem do paciente zero tem elo de intrusao para ${vector}`, () => {
      const { logs, patientZero } = generateFor(vector);
      // Unicidade da cadeia: a intrusao (acao inicial + execucao) acontece em UM
      // host apenas; sem segunda intrusao igualmente plausivel.
      const intrusionHosts = new Set(
        logs
          .filter((l) => l.chainLink === 'INITIAL_ACTION' || l.chainLink === 'ARTIFACT_EXECUTION')
          .map((l) => l.assetId),
      );
      expect([...intrusionHosts]).toEqual([patientZero.assetId]);
    });
  }

  it('o canal da acao inicial corresponde ao vetor sorteado', () => {
    // Cada familia de cenario tem seu canal decisivo: e o que torna a cadeia
    // comprovavel por investigacao (e nao adivinhavel pela presenca do canal).
    for (const vector of ATTACK_VECTORS) {
      const { logs } = generateFor(vector);
      const initial = logs.find((l) => l.chainLink === 'INITIAL_ACTION')!;
      expect(initial.source).toBe(VECTOR_TEMPLATES[vector].decisiveSource);
    }
  });

  it('os tres vetores produzem cadeias decisivas distintas entre si', () => {
    const decisive = ATTACK_VECTORS.map((v) => VECTOR_TEMPLATES[v].decisiveSource);
    expect(new Set(decisive).size).toBe(ATTACK_VECTORS.length);
  });
});

describe('confidencialidade dos eventos do SIEM (FR-047)', () => {
  /** Rotulos proibidos: nenhum campo pode entregar a resposta de graca. */
  const FORBIDDEN = [
    'patient-zero',
    'patient_zero',
    'paciente zero',
    'pacientezero',
    'winning-file',
    'winning_file',
    'gabarito',
    'answer',
    'correct-vector',
    'vetor correto',
  ];

  for (const vector of ATTACK_VECTORS) {
    it(`nao usa rotulos de gabarito em nenhum campo para ${vector}`, () => {
      const { logs } = generateFor(vector);
      for (const log of logs) {
        const blob = JSON.stringify({
          eventType: log.eventType,
          searchText: log.searchText,
          structured: log.structured,
        }).toLowerCase();
        for (const needle of FORBIDDEN) {
          expect(blob, `evento ${log.eventType} contem "${needle}"`).not.toContain(needle);
        }
      }
    });

    it(`nao nomeia o vetor sorteado como classificacao para ${vector}`, () => {
      const { logs } = generateFor(vector);
      for (const log of logs) {
        const blob = JSON.stringify(log.structured).toLowerCase();
        // O nome tecnico do vetor (enum) nunca aparece em um campo de correlacao.
        expect(blob).not.toContain(vector.toLowerCase());
      }
    });
  }
});

describe('determinismo e disponibilidade (FR-043)', () => {
  it('a mesma seed produz exatamente os mesmos eventos', () => {
    const a = generateFor('PHISHING', 'RH-02', 'seed-determinismo');
    const b = generateFor('PHISHING', 'RH-02', 'seed-determinismo');
    expect(JSON.stringify(a.logs)).toBe(JSON.stringify(b.logs));
  });

  it('seeds diferentes produzem conjuntos diferentes', () => {
    const a = generateFor('USB', 'RH-02', 'seed-a');
    const b = generateFor('USB', 'RH-02', 'seed-b');
    expect(JSON.stringify(a.logs)).not.toBe(JSON.stringify(b.logs));
  });

  it('os elos iniciais estao disponiveis desde o inicio da rodada', () => {
    for (const vector of ATTACK_VECTORS) {
      const { logs } = generateFor(vector);
      const essentials = logs.filter((l) => l.chainLink !== null);
      // FR-043: nenhuma pista essencial depende de tempo de jogo nem de contencao.
      for (const log of essentials) {
        expect(log.availableAtGameMs, `elo ${log.chainLink} atrasado`).toBe(0);
      }
    }
  });

  it('nenhum evento tem disponibilidade negativa e todos pertencem a run', () => {
    const { logs } = generateFor('PIRATED_SOFTWARE');
    for (const log of logs) {
      expect(log.availableAtGameMs).toBeGreaterThanOrEqual(0);
      expect(log.runId).toBe(RUN_ID);
      expect(log.timestampUtc).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    }
  });
});
