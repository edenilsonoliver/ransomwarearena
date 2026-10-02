/**
 * Leitura e validacao de forma do CSV de importacao de contas.
 */
import { describe, expect, it } from 'vitest';
import {
  MAX_IMPORT_ROWS,
  parseUserCsv,
  splitCsv,
} from '../../../apps/api/src/modules/identity/user-csv-import.js';

describe('splitCsv', () => {
  it('aceita ponto e virgula (Excel pt-BR), BOM e CRLF', () => {
    const rows = splitCsv('﻿nome;login\r\nAna;ana\r\n');
    expect(rows).toEqual([
      { line: 1, cells: ['nome', 'login'] },
      { line: 2, cells: ['Ana', 'ana'] },
    ]);
  });

  it('respeita aspas, aspas escapadas e separador dentro de aspas', () => {
    const rows = splitCsv('a,b\n"Silva, Ana","diz ""oi"""\n');
    expect(rows[1]!.cells).toEqual(['Silva, Ana', 'diz "oi"']);
  });

  it('ignora linhas em branco mantendo a numeracao real', () => {
    const rows = splitCsv('a,b\n\n\nc,d\n');
    expect(rows.map((r) => r.line)).toEqual([1, 4]);
  });
});

describe('parseUserCsv', () => {
  it('le cabecalho com acentos/maiusculas e mapeia papeis em portugues', () => {
    const result = parseUserCsv(
      'Nome;Login;Senha;Papel;Equipe\n' +
        'Ana Souza;ANA;senha-forte-1;Jogador;Vermelha\n' +
        'Bruno;bruno;senha-forte-2;facilitador;\n' +
        'Carla;carla;senha-forte-3;;Azul\n',
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.rows).toEqual([
      { line: 2, displayName: 'Ana Souza', login: 'ana', password: 'senha-forte-1', role: 'PLAYER', team: 'Vermelha' },
      { line: 3, displayName: 'Bruno', login: 'bruno', password: 'senha-forte-2', role: 'FACILITATOR', team: null },
      { line: 4, displayName: 'Carla', login: 'carla', password: 'senha-forte-3', role: 'PLAYER', team: 'Azul' },
    ]);
  });

  it('sem cabecalho, usa a ordem nome, login, senha, papel, equipe', () => {
    const result = parseUserCsv('Ana,ana,senha-forte-1,ADMIN,\n');
    expect(result.ok && result.rows[0]!.role).toBe('ADMIN');
  });

  it('aceita colunas em outra ordem quando ha cabecalho', () => {
    const result = parseUserCsv('equipe,senha,login,nome\nAzul,senha-forte-1,ana,Ana\n');
    expect(result.ok && result.rows[0]).toMatchObject({ login: 'ana', team: 'Azul', role: 'PLAYER' });
  });

  it('reporta todos os erros por linha, sem ecoar a senha', () => {
    const result = parseUserCsv(
      'nome;login;senha;papel;equipe\n' +
        ';ab;curta;chefe;\n' +
        'Ana;ana;senha-forte-1;;\n' +
        'Ana 2;ANA;senha-forte-2;;\n',
    );
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.errors.map((e) => e.line)).toEqual([2, 4]);
    const first = result.errors[0]!.message;
    expect(first).toContain('nome vazio');
    expect(first).toContain('login com menos de 3');
    expect(first).toContain('senha com menos de 10');
    expect(first).toContain('papel "chefe" invalido');
    expect(first).not.toContain('curta');
    expect(result.errors[1]!.message).toContain('repetido (linha 3)');
  });

  it('recusa arquivo vazio ou so com cabecalho', () => {
    expect(parseUserCsv('').ok).toBe(false);
    expect(parseUserCsv('nome;login;senha\n').ok).toBe(false);
  });

  it(`limita a ${MAX_IMPORT_ROWS} contas por arquivo`, () => {
    const lines = Array.from(
      { length: MAX_IMPORT_ROWS + 1 },
      (_, i) => `U${i};user${i};senha-forte-${i}`,
    );
    const result = parseUserCsv(`nome;login;senha\n${lines.join('\n')}`);
    expect(result.ok).toBe(false);
  });
});
