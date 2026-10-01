# Backup e restauração do SQLite (T107)

Este documento cobre como fazer backup e restauração do banco de dados único do
ACME Ransomware Arena (`data/arena.sqlite`), operando em modo WAL (Write-Ahead
Logging), conforme decidido em `research.md` (seção 3) e `plan.md`.

## Por que não basta copiar o arquivo principal

Com WAL ativo, o SQLite mantém três arquivos relacionados:

```
arena.sqlite       # banco principal
arena.sqlite-wal    # write-ahead log: transações confirmadas ainda não
                     # mescladas ao arquivo principal
arena.sqlite-shm    # memória compartilhada de coordenação do WAL
```

Copiar apenas `arena.sqlite` enquanto o processo está rodando produz um backup
**inconsistente**: transações já confirmadas (e já reconhecidas a clientes via
WebSocket) podem existir apenas no `-wal` e ficariam de fora da cópia. Isso
violaria a garantia de persistência que `spec.md` (SC-002, SC-010) exige —
"cadastros e pontuação permanecem íntegros e consultáveis após reinício".

## Opção 1 — Backup a quente com a API de backup online (recomendado)

O comando `.backup` do `sqlite3` CLI (quando disponível no ambiente de
operação) usa a API de backup online do SQLite: lê o banco de forma consistente
mesmo com o processo da aplicação ativo e com transações em andamento, sem
exigir parada do serviço.

```bash
sqlite3 data/arena.sqlite ".backup 'backups/arena-$(date +%Y%m%dT%H%M%S).sqlite'"
```

Em ambientes sem o binário `sqlite3` instalado (ex.: esta máquina de
desenvolvimento), a mesma API de backup online está disponível diretamente via
Node, porque é a função `backup` de `node:sqlite` (usada pelo driver deste
projeto, ver `apps/api/src/db/driver.ts`):

```js
const { DatabaseSync, backup } = require('node:sqlite');
const db = new DatabaseSync('data/arena.sqlite');
await backup(db, 'backups/arena-2026-09-30T231600.sqlite');
db.close();
```

Um pequeno script Node equivalente pode ser mantido em `scripts/backup.mjs` e
agendado com as mesmas garantias do `.backup` do CLI. Ambas as formas produzem
um único arquivo de banco **sem** WAL pendente — o arquivo de saída é
diretamente restaurável sem precisar dos arquivos `-wal`/`-shm` de origem.

Agendamento sugerido (systemd timer, cron, ou tarefa agendada do orquestrador):
diário fora de janelas de sessão ativa, mais um backup manual antes de qualquer
deploy planejado (ver `research.md` seção sobre deploy fora de partidas).

## Opção 2 — Backup com parada controlada

Quando o utilitário `sqlite3` não estiver disponível no ambiente de operação:

1. Avisar os facilitadores e aguardar que nenhuma sessão esteja em `RUNNING`
   (ou pausar todas explicitamente — `POST /matches/:id/pause` para cada
   sessão ativa).
2. Parar o processo da aplicação (`SIGTERM`, que a aplicação trata para
   liberar o lock de instância e fechar a conexão de forma limpa — ver
   `apps/api/src/server.ts`).
3. Copiar os três arquivos juntos (`arena.sqlite`, `arena.sqlite-wal`,
   `arena.sqlite-shm`, se existirem) para o destino do backup.
4. Reiniciar o processo. Ao subir, `RecoveryService` trata a sessão que
   estava em `RUNNING` como pausada para recuperação (ver FR-068), então uma
   parada planejada antes do backup é preferível a uma interrupção abrupta.

## Restauração

1. Parar o processo da aplicação, se estiver rodando.
2. Remover (ou mover para um local de quarentena) o `arena.sqlite` atual e
   quaisquer `arena.sqlite-wal`/`arena.sqlite-shm` residuais.
3. Copiar o arquivo de backup para `data/arena.sqlite` (caminho controlado por
   `ACME_DB_PATH`, default `data/arena.sqlite`).
4. Iniciar o processo normalmente. `runMigrations` (`apps/api/src/db/connection.ts`)
   roda na inicialização e é idempotente: migrations já aplicadas no backup são
   puladas (tabela `schema_migrations`), e qualquer migration mais nova que o
   backup não tenha visto é aplicada automaticamente.

## Teste de restauração executado (validação real)

Procedimento executado de fato neste repositório (sem `sqlite3` CLI disponível
no ambiente, usando a API de backup online via Node) para validar que o ciclo
backup → restauração preserva dados corretamente:

```bash
# 1. Abrir um banco de teste já com as 5 migrations aplicadas e inserir um
#    usuário de teste diretamente (equivalente a criar uma conta via API).
node -e "
  const { openAndMigrate } = require('./apps/api/dist/db/connection.js');
  const handle = await openAndMigrate('C:/tmp/acme-backup-test/live.sqlite');
  handle.db.prepare('INSERT INTO users (...) VALUES (...)').run(...);
  handle.close();
"

# 2. Backup a quente via a mesma API de backup online que o '.backup' do CLI usa
node -e "
  const { DatabaseSync, backup } = require('node:sqlite');
  const db = new DatabaseSync('C:/tmp/acme-backup-test/live.sqlite');
  await backup(db, 'C:/tmp/acme-backup-test/backup.sqlite');
  db.close();
"

# 3. Simular desastre: apagar o banco "de produção"
rm C:/tmp/acme-backup-test/live.sqlite

# 4. Restaurar a partir do backup
cp C:/tmp/acme-backup-test/backup.sqlite C:/tmp/acme-backup-test/live.sqlite

# 5. Confirmar que os dados existem no arquivo restaurado
node -e "
  const { DatabaseSync } = require('node:sqlite');
  const db = new DatabaseSync('C:/tmp/acme-backup-test/live.sqlite', { readOnly: true });
  console.log(db.prepare('SELECT id, display_name, login_normalized, role FROM users').all());
  console.log(db.prepare('SELECT COUNT(*) as n FROM schema_migrations').get());
"
```

**Resultado real observado**: o usuário `daacf682-761f-4889-83fc-0b929ba9ee4d`
("Teste Backup", login `teste.backup`, papel `ADMIN`) criado antes do backup
reapareceu **intacto** no arquivo restaurado, com o mesmo UUID, e a tabela
`schema_migrations` manteve a contagem de 5 migrations aplicadas — sem exigir
reaplicação de schema na restauração. O arquivo de backup teve exatamente o
mesmo tamanho em bytes do arquivo original (319.488 bytes), confirmando que a
API de backup online copiou o banco de forma completa e consistente.

## O que NÃO fazer

- Não copiar apenas `arena.sqlite` com o processo rodando (ver seção acima).
- Não usar `rsync`/`cp` incremental em `arena.sqlite` enquanto `arena.sqlite-wal`
  existir e tiver tamanho maior que zero — o resultado é indefinido.
- Não restaurar um backup mais antigo sobre um banco mais novo sem avaliar o
  impacto: resultados de sessões realizadas depois do backup seriam perdidos.
  Isso é aceitável para recuperação de desastre, mas deve ser uma decisão
  consciente do operador, nunca automática.
