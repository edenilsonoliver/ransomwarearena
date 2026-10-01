/**
 * T098 (verificacao sem navegador) — o texto do modal obrigatorio nunca revela a
 * solucao (FR-057, secao 9 do documento fonte).
 *
 * O E2E `tests/e2e/rules-modal-no-leak.spec.ts` cobre o DOM renderizado, mas
 * depende de um servidor com browser instalado e faz auto-skip sem ele. Este
 * teste roda sempre na suite Vitest e cobre a FONTE do texto, que e onde um
 * vazamento seria introduzido por engano.
 *
 * O arquivo de origem e lido como texto (e nao importado), porque `RulesModal.tsx`
 * e um modulo React/TSX e o ambiente de teste da suite e Node puro. Ler o fonte
 * tambem cobre comentarios e strings auxiliares, nao apenas o texto exportado.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const MODAL_SOURCE = fileURLToPath(
  new URL('../../../apps/web/src/features/lobby/RulesModal.tsx', import.meta.url),
);
const HELP_SOURCE = fileURLToPath(
  new URL('../../../apps/web/src/features/hud/HelpButton.tsx', import.meta.url),
);

const source = readFileSync(MODAL_SOURCE, 'utf8');
const helpSource = readFileSync(HELP_SOURCE, 'utf8');

/**
 * Extrai os literais de string do arquivo — o texto que o jogador pode ver.
 * Comentarios `/** ... *\/` explicam os guardrails e podem citar os termos
 * proibidos como PROIBICAO (ex.: "nunca cita RAFUA"); o que nao pode e um termo
 * proibido chegar ao DOM, portanto a checagem estrita roda sobre os literais.
 */
function stringLiterals(text: string): string {
  // Remove comentarios de bloco e de linha antes de coletar as strings.
  const withoutComments = text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');
  const matches = withoutComments.match(/'[^']*'|"[^"]*"|`[^`]*`/g) ?? [];
  return matches.join('\n').toLowerCase();
}

const modalLiterals = stringLiterals(source);
const helpLiterals = stringLiterals(helpSource);

describe('Modal de regras — nunca revela a solucao (FR-057)', () => {
  it('nao cita o nome do marcador de protecao', () => {
    expect(modalLiterals).not.toContain('rafua');
    expect(helpLiterals).not.toContain('rafua');
    // Nem mesmo nos comentarios de codigo, para o caso de um copiar-e-colar
    // acidental de texto de comentario para o JSX.
    expect(source.toLowerCase()).not.toContain('rafua');
    expect(helpSource.toLowerCase()).not.toContain('rafua');
  });

  it('nao cita nenhum valor do enum de vetor como resposta revelada', () => {
    for (const vector of ['phishing', 'usb', 'pirated_software']) {
      expect(modalLiterals, `vetor ${vector} citado no modal`).not.toContain(vector);
      expect(helpLiterals, `vetor ${vector} citado na ajuda`).not.toContain(vector);
    }
    // Tambem nao usa os rotulos em portugues de um vetor especifico.
    expect(modalLiterals).not.toContain('pendrive');
    expect(modalLiterals).not.toContain('software pirata');
  });

  it('nao cita o caminho exato da solucao', () => {
    // Nenhum caminho de arquivo concreto (`C:\ALGO`) aparece no texto do modal.
    expect(modalLiterals).not.toMatch(/c:\\\\?[a-z0-9._-]+/i);
  });

  it('nao nomeia nenhum usuario ficticio nem hostname de inventario', () => {
    // Os prefixos de inventario do cenario (FIN-, CTB-, RH-, SEC-, ERP-) nunca
    // aparecem: citar um host especifico seria apontar um candidato a paciente
    // zero.
    expect(modalLiterals).not.toMatch(/\b(fin|ctb|rh|sec|erp)-\d/i);
  });

  it('mantem o titulo, o selo e os termos conceituais esperados', () => {
    expect(source).toContain('ACME SOB ATAQUE');
    expect(source).toContain('EXERCICIO SIMULADO');
    // O conceito de paciente zero PRECISA aparecer: e o que o jogador procura.
    expect(modalLiterals).toContain('paciente zero');
    // E a mencao ao botao "Ajuda", como manda a secao 9.
    expect(modalLiterals).toContain('ajuda');
  });

  it('descreve a protecao de forma generica, sem entregar o marcador', () => {
    // A frase da secao 9 fala de "protecao correta" — conceito, nao nome.
    expect(modalLiterals).toContain('protecao correta');
    // E nao promete revelar o nome do arquivo.
    expect(modalLiterals).not.toMatch(/nome do arquivo (e|sera)/i);
  });
});
