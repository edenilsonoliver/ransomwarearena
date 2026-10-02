# Phase 1 Data Model: ACME Ransomware Arena

Deriva das Key Entities de `spec.md` e do modelo relacional detalhado na seção 14 do documento fonte. UUIDs (ou identificadores opacos equivalentes) em todas as chaves primárias; chaves estrangeiras habilitadas; tempos civis em UTC, tempos de jogo em inteiros de milissegundos.

## Entidades

### User (`users`)

Representa uma conta de pessoa no sistema.

| Campo | Tipo | Regras |
|---|---|---|
| id | UUID | PK |
| display_name | string | — |
| login_normalized | string | UNIQUE; sem diferenciação de maiúsculas/minúsculas; sem espaços nas extremidades |
| password_hash | string | Argon2id; nunca texto claro |
| role | enum | `ADMIN`, `FACILITATOR`, `PLAYER` |
| active | boolean | desativação lógica; exclusão física proibida se romper histórico |
| must_change_password | boolean | true após emissão de senha temporária |
| created_at / updated_at | timestamp UTC | — |

Relacionamentos: um `User` pode pertencer a várias `Team` ao longo do tempo (via `team_memberships`), mas representa apenas uma equipe por `Match` (congelado em `match_participants`).

### AuthSession (`auth_sessions`)

| Campo | Tipo | Regras |
|---|---|---|
| id | UUID | PK |
| token_hash | string | UNIQUE; nunca armazenar token em claro |
| user_id | UUID | FK → users |
| created_at / expires_at / revoked_at | timestamp UTC | revogação imediata no logout/desativação |

### Team (`teams`)

| Campo | Tipo | Regras |
|---|---|---|
| id | UUID | PK |
| name | string | UNIQUE |
| color | string | cor/ícone de identificação visual |
| active | boolean | desativação lógica |
| created_at / updated_at | timestamp UTC | — |

### TeamMembership (`team_memberships`)

| Campo | Tipo | Regras |
|---|---|---|
| team_id | UUID | FK → teams |
| user_id | UUID | FK → users |
| joined_at / left_at | timestamp UTC | apenas a associação vigente (left_at nulo) é considerada ativa |

### Match (`matches`)

Sessão competitiva vinculando duas ou mais equipes.

| Campo | Tipo | Regras |
|---|---|---|
| id | UUID | PK |
| title | string | — |
| status | enum | `DRAFT` → `LOBBY` → `RUNNING` ↔ `PAUSED` → `FINISHED`; `CANCELLED` terminal administrativo. A sessão vai a `FINISHED` automaticamente quando a ÚLTIMA rodada termina (o relógio para nesse instante) |
| rules_version | string | versão do texto de regras exibido no modal |
| scenario_version | string | versão dos templates de cenário usados |
| config_json | JSON | perfil de dificuldade/cadência (ver Cadência de Rodada abaixo) |
| active_elapsed_ms | integer | tempo de jogo ativo acumulado |
| clock_anchor_utc | timestamp UTC | âncora monotônica para avanço do relógio |
| persisted_clock_utc | timestamp UTC | checkpoint de recuperação |
| created_by | UUID | FK → users (facilitador/admin criador) |
| created_at / updated_at | timestamp UTC | — |

### MatchFacilitator (`match_facilitators`)

Chave composta `(match_id, user_id)` — associação de facilitadores responsáveis por uma sessão.

### MatchTeam / Run (`match_teams`)

Representa a rodada isolada de uma equipe dentro de uma sessão (o termo "run" usado no restante deste modelo refere-se a esta entidade).

| Campo | Tipo | Regras |
|---|---|---|
| id (run_id) | UUID | PK |
| match_id | UUID | FK → matches |
| team_id | UUID | FK → teams |
| team_name_snapshot | string | nome da equipe congelado no início |
| status | enum | `ACTIVE`, `WON_PROTECTION`, `LOST_ERP`, `TIMEOUT`, `CANCELLED` |
| score | integer | projeção atualizada a partir de `score_events`; nunca negativo |
| revision | integer | controle de concorrência otimista |
| ended_at_game_ms | integer nullable | instante de tempo de jogo do resultado terminal |
| end_reason | string nullable | — |

Restrição: UNIQUE(match_id, team_id) — uma equipe tem no máximo uma rodada por sessão.

### MatchParticipant (`match_participants`)

Congela a composição de jogadores de uma equipe no início da sessão.

| Campo | Tipo | Regras |
|---|---|---|
| match_id | UUID | FK → matches |
| run_id | UUID | FK → match_teams |
| user_id | UUID | FK → users |
| display_name_snapshot | string | nome congelado no início |
| ready_at | timestamp UTC nullable | confirmação de leitura das regras |
| rules_ack_version | string | versão do texto de regras confirmado |

Restrição: UNIQUE(match_id, user_id) — um usuário representa uma única equipe por sessão.

### RunScenario (`run_scenarios`)

Cenário privado de uma rodada — **acesso restrito ao backend**, nunca serializado como DTO de jogador.

| Campo | Tipo | Regras |
|---|---|---|
| run_id | UUID | UNIQUE; FK → match_teams |
| seed | string | gerada no backend, privada |
| patient_zero_asset_id | UUID | um dos 10 PCs de negócio da rodada |
| vector | enum | `PHISHING`, `USB`, `PIRATED_SOFTWARE` |
| target_order_json | JSON | ordem embaralhada dos 9 PCs vulneráveis (exclui paciente zero) |
| truth_json | JSON | gabarito completo (marcador válido, cadeia causal, respostas corretas) |
| template_version | string | versão dos templates de geração de evidências |

### Asset (`assets`)

Um dos 13 ativos visíveis de uma rodada.

| Campo | Tipo | Regras |
|---|---|---|
| id | UUID | PK |
| run_id | UUID | FK → match_teams |
| inventory_code | string | ex.: `FIN-01`, `ERP-01` (reutilizável entre equipes; `asset_id` não é compartilhado) |
| role | enum | `BUSINESS_PC`, `ERP`, `SECURITY_CONSOLE`, `SIEM_CONSOLE` |
| hostname | string | ex.: `ACME-FIN-01` |
| ip | string | IP simulado, rótulo apenas |
| fictional_user | string | usuário fictício da narrativa (não é conta de jogador) |
| condition | enum | `NORMAL`, `ALERT`, `ENCRYPTED` |
| connectivity | enum | `CONNECTED`, `ISOLATED_FW`, `NIC_DISABLED` |
| alert_deadline_ms | integer nullable | prazo de jogo do alerta ativo, quando aplicável |
| revision | integer | controle de concorrência otimista (`expectedAssetRevision`) |

Restrições: UNIQUE(run_id, inventory_code), UNIQUE(run_id, ip).

### VirtualFile (`virtual_files`)

| Campo | Tipo | Regras |
|---|---|---|
| id | UUID | PK |
| run_id | UUID | FK → match_teams |
| asset_id | UUID | FK → assets |
| normalized_name | string | nome normalizado (case-insensitive, sem extensão para o marcador válido) |
| display_name | string | nome como digitado |
| virtual_directory | string | sempre `C:\` no MVP |
| created_by | UUID nullable | FK → users; nulo se pré-existente do cenário |
| created_at_game_ms | integer | — |
| origin | enum | `SCENARIO_SEED` (paciente zero), `PLAYER_CREATED` |

Restrição: UNIQUE(asset_id, virtual_directory, normalized_name) — criação idempotente.

### FirewallRule (`firewall_rules`)

| Campo | Tipo | Regras |
|---|---|---|
| id | UUID | PK |
| run_id | UUID | FK → match_teams |
| asset_id | UUID | FK → assets |
| target_ip | string | validado contra a rodada e estado de alerta |
| action | enum | `BLOCK` (único valor no MVP) |
| direction | enum | entrada e saída, fixo |
| enabled | boolean | — |
| created_by | UUID | FK → users |
| created_at_game_ms | integer | — |

Restrição: UNIQUE(asset_id) — uma regra por host.

### ScheduledEvent (`scheduled_events`)

Evento futuro autoritativo do motor (início de alerta, criptografia, alerta final do ERP, expiração de contenção).

| Campo | Tipo | Regras |
|---|---|---|
| id | UUID | PK |
| run_id | UUID | FK → match_teams |
| due_game_ms | integer | prazo de disparo em tempo de jogo |
| kind | enum | `ALERT_START`, `ENCRYPT_DEADLINE`, `ERP_FINAL_ALERT`, `CONTAINMENT_EXPIRE`, `ROUND_TIMEOUT` |
| asset_id | UUID nullable | FK → assets |
| status | enum | pendente/processado/suprimido |
| payload_json | JSON | dados adicionais do evento |

Índice: (status, due_game_ms) para varredura eficiente do scheduler.

### SimulatedLog (`simulated_logs`)

Evento investigativo sintético do SIEM.

| Campo | Tipo | Regras |
|---|---|---|
| id | UUID | PK |
| run_id | UUID | FK → match_teams |
| asset_id | UUID | FK → assets |
| timestamp_utc | timestamp UTC | horário exibido, com timezone |
| available_at_game_ms | integer | instante de tempo de jogo a partir do qual o endpoint entrega este log (nunca logs futuros) |
| source | enum | `MAIL`, `ENDPOINT`, `USB`, `BROWSER`, `NETWORK`, `FIREWALL` |
| event_type | string | taxonomia sintética do jogo |
| structured_json | JSON | campos como `correlationId`, `sourceIp`, `processName`, `artifactHash`, etc. |
| search_text | string | campo indexado para busca textual parametrizada |

Índices: (run_id, timestamp_utc), (run_id, asset_id), (run_id, source).

### InvestigationDraft (`investigation_drafts`)

Rascunho compartilhado do formulário de diagnóstico por rodada.

| Campo | Tipo | Regras |
|---|---|---|
| run_id | UUID | UNIQUE; FK → match_teams |
| draft_json | JSON | conteúdo em edição colaborativa |
| revision | integer | controle de concorrência |
| updated_by | UUID | FK → users |
| updated_at_game_ms | integer | — |

### InvestigationAttempt (`investigation_attempts`)

Tentativa de submissão formal do diagnóstico (histórico preservado).

| Campo | Tipo | Regras |
|---|---|---|
| id | UUID | PK |
| run_id | UUID | FK → match_teams |
| actor_id | UUID | FK → users |
| submitted_json | JSON | paciente zero, vetor, usuário, evidências, justificativa |
| is_correct | boolean | — |
| submitted_at_game_ms | integer | usado para calcular cooldown de 60s e limite de 3 tentativas |

### ScoreEvent (`score_events`)

Fonte contábil imutável do placar.

| Campo | Tipo | Regras |
|---|---|---|
| id | UUID | PK |
| run_id | UUID | FK → match_teams |
| actor_id | UUID | FK → users (autor da ação, para auditoria — pontuação pertence à equipe) |
| asset_id | UUID nullable | FK → assets, quando aplicável |
| kind | enum | `FIREWALL_CONTAINMENT`, `NIC_CONTAINMENT`, `DIAGNOSIS_CORRECT`, `PROTECTION_WIN` |
| points | integer | 10, 5 ou 500 conforme `kind` |
| dedup_key | string | UNIQUE; ex.: `run:asset:containment`, `run:diagnosis`, `run:protection-win` |
| created_at_game_ms | integer | — |

### CommandReceipt (`command_receipts`)

Garante idempotência de comandos.

| Campo | Tipo | Regras |
|---|---|---|
| run_id | UUID | FK → match_teams |
| actor_id | UUID | FK → users |
| command_id | UUID | identificador único fornecido pelo cliente |
| payload_hash | string | hash do corpo do comando; reuso com corpo diferente = conflito |
| result_json | JSON | resposta original, retornada em caso de retry |

Restrição: UNIQUE(run_id, command_id).

### DomainEvent (`domain_events`)

Registro sequencial público, usado para sincronizar clientes via replay.

| Campo | Tipo | Regras |
|---|---|---|
| run_id | UUID | FK → match_teams |
| sequence | integer | monotônico por run |
| type | enum | ex.: `ASSET_ALERT_STARTED`, `ASSET_ISOLATED`, `ASSET_ENCRYPTED`, `FILE_CREATED`, `SCORE_CHANGED`, `RUN_ENDED`, etc. |
| public_payload_json | JSON | apenas dados públicos (nunca gabarito) |
| game_time_ms | integer | — |

Restrição: UNIQUE(run_id, sequence).

### AuditEvent (`audit_events`)

Trilha administrativa/operacional real do aplicativo (distinta dos logs fictícios do SIEM).

| Campo | Tipo | Regras |
|---|---|---|
| id | UUID | PK |
| actor_id | UUID | FK → users |
| action | string | ex.: pausa de sessão, cancelamento, criação de conta |
| target_type / target_id | string / UUID | recurso afetado |
| result | string | sucesso/falha |
| timestamp_utc | timestamp UTC | — |

Nunca contém senhas ou tokens.

## Regras de integridade entre rodadas

- Nenhuma relação cruza `run_id` diferentes: chaves compostas `(run_id, asset_id)` (ou equivalente validado em transação) em todas as tabelas relacionadas a ativos.
- O mesmo `inventory_code` (ex.: `FIN-01`) pode existir em todas as rodadas de uma sessão, mas cada `asset_id` (UUID) é exclusivo de uma rodada — nunca compartilhado entre equipes.

## Cadência de rodada (parte de `matches.config_json`)

Valores default, iguais para todas as equipes de uma sessão (parametrizáveis por perfil de dificuldade antes do início):

| Parâmetro | Default |
|---|---|
| Duração da rodada | 1.200.000 ms (20 minutos) |
| Primeiro alerta | +45.000 ms após início |
| Intervalo entre alertas | 75.000 ms |
| Prazo de contenção por alerta | 10.000 ms |
| Tamanho máximo de uma onda de ataque | 3 ativos (`maxAttackWaveSize`; 1 = um por vez). O tamanho de cada onda é sorteado entre 1 e o máximo pela seed da equipe; dentro da onda, 10 a 250 ms entre um ativo e o seguinte |
| Alertas simultâneos por equipe | Até 3 por onda; **sem limite total**: reataques de hosts cujo isolamento expirou (`CONTAINMENT_EXPIRE`) podem cair durante a janela de outro alerta (decisão de produto) |
| Alerta final do ERP | +15.000 ms após criptografia do 9º PC vulnerável |
| Prazo do ERP após alerta | 10.000 ms |
| Duração de uma contenção (firewall/NIC) | sorteada entre 60.000 e 150.000 ms (`containmentTtlMinMs`/`containmentTtlMaxMs`; máximo 0 desliga a expiração) |
| Intervalo até o reataque após a expiração | 20.000 ms (`reattackDelayMs`) |

## Máquina de estados de um Asset

```
NORMAL (sem marcador) --[slot de ataque]--> ALERT (deadline = agora + 10s)
NORMAL (com marcador) --[slot de ataque]--> NORMAL (log de execução suprimida)
ALERT --[bloqueio de firewall confirmado antes do prazo]--> NORMAL + ISOLATED_FW (+10, uma vez)
ALERT --[placa desativada antes do prazo]--> NORMAL + NIC_DISABLED (+5, uma vez)
ALERT --[arquivo válido criado antes do prazo]--> NORMAL (cancela deadline, sem pontos de isolamento)
ALERT --[prazo atingido sem proteção/contenção]--> ENCRYPTED (somente resgate)
NORMAL | ISOLATED_FW | NIC_DISABLED --[arquivo válido criado]--> preserva conectividade, satisfaz marcador
NORMAL + ISOLATED_FW | NIC_DISABLED (sem marcador) --[CONTAINMENT_EXPIRE]--> NORMAL + CONNECTED, evento ASSET_PROTECTION_REMOVED, novo ataque em reattackDelayMs
NORMAL + ISOLATED_FW | NIC_DISABLED (com marcador) --[CONTAINMENT_EXPIRE]--> inalterado (expiração suprimida; o marcador é permanente)
ENCRYPTED --[qualquer comando de alteração]--> rejeitado; estado inalterado
ENCRYPTED (evento) --> grava no SIEM o registro `MASS_FILE_RENAME` do host, com o horário real da criptografia (nunca pré-gerado)
```

Cada `Asset` de negócio recebe uma janela de ataque no plano inicial da rodada, e outra a cada vez que uma contenção (firewall/NIC) dele expira — só a proteção pelo marcador é definitiva. A pontuação de contenção continua sendo concedida uma única vez por ativo, mesmo que ele seja contido de novo; o `Asset` `role=ERP` só entra nessa máquina quando a condição de alerta final é disparada (ver FR-029). Os consoles de TI (`SECURITY_CONSOLE`, `SIEM_CONSOLE`) nunca transicionam para `ALERT` nem `ENCRYPTED`.

## Condições terminais de uma Run

- **WON_PROTECTION**: todos os `Asset` com `role != SECURITY_CONSOLE/SIEM_CONSOLE` e `condition != ENCRYPTED` possuem `VirtualFile` com o `normalized_name` do marcador válido daquela run, e houve ao menos uma criação válida pela própria equipe.
- **LOST_ERP**: o `Asset` com `role = ERP` atinge `condition = ENCRYPTED`.
- **TIMEOUT**: `active_elapsed_ms` da `Match` atinge 1.200.000 ms sem `WON_PROTECTION` nem `LOST_ERP` prévios.
- **CANCELLED**: ação administrativa explícita, distinta de derrota, excluída do ranking competitivo.
