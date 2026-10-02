# Relatório da simulação — 2 times × 4 jogadores

Gerado em 2026-10-02 18:21:50 UTC. Reproduzir: `npx vitest run --config vitest.sim.config.ts`

A simulação executa partidas completas com a **API HTTP e o WebSocket reais**, o **scheduler real** e um **relógio falso** (só `Date`), com 8 jogadores-bot em 2 times. Ela não altera o jogo: só observa e relata. Serve também como **teste de regressão** — cada defeito encontrado numa execução anterior virou uma verificação que precisa continuar passando.

## Resumo

- **0** defeitos distintos (0 críticos, 0 altos), **0** observações de design, **0** falhas do próprio harness.
- **1.090.244** verificações avaliadas (106 regras distintas) em **5** partidas completas (2 times × 4 jogadores) mais os cenários dirigidos de segurança e persistência.
- Sondas dirigidas: 0 confirmadas, 14 não reproduzidas, 3 mantidas por decisão.

## O que se manteve íntegro

Verificações avaliadas por tema e o número de violações encontradas:

| Tema | Avaliações | Violações |
|---|---|---|
| Pontuação | 64.998 | 0 ✅ |
| Estado dos ativos, alertas e prazos | 605.325 | 0 ✅ |
| Ciclo de contenção, expiração e reataque | 317.163 | 0 ✅ |
| Fim de rodada e vitória | 23.223 | 0 ✅ |
| Eventos em tempo real (sequência, WebSocket) | 15.131 | 0 ✅ |
| Diagnóstico do SIEM | 20.630 | 0 ✅ |
| Tempo de jogo, pausa e reinício do servidor | 6.984 | 0 ✅ |
| Consistência da persistência | 22.237 | 0 ✅ |
| Idempotência e concorrência | 1.151 | 0 ✅ |
| Isolamento entre equipes e vazamento de gabarito | 12.527 | 0 ✅ |
| Autorização, sessão e CSRF | 112 | 0 ✅ |
| Validação de entrada e limites | 714 | 0 ✅ |

## Execuções

| Cenário | Seeds (A / B) | Fim (jogo) | Equipe A | Equipe B | Alertas simultâneos máx. (A/B) | Partida ao final |
|---|---|---|---|---|---|---|
| S1#1 | `alfa-1` / `beta-1` | 19m39s | WON_PROTECTION · 1030 pts · fim 4m34s · perdidos 0 · 39 eventos | LOST_ERP · 55 pts · fim 19m39s · perdidos 10 · 154 eventos | 1 / 3 | FINISHED |
| S1#2 | `alfa-2` / `beta-2` | 20m00s | WON_PROTECTION · 1025 pts · fim 4m30s · perdidos 0 · 42 eventos | TIMEOUT · 45 pts · fim 20m00s · perdidos 7 · 160 eventos | 3 / 3 | FINISHED |
| S1#3 | `alfa-3` / `beta-3` | 20m00s | WON_PROTECTION · 1040 pts · fim 4m37s · perdidos 0 · 42 eventos | TIMEOUT · 85 pts · fim 20m00s · perdidos 7 · 206 eventos | 2 / 5 | FINISHED |
| S2#1 | `rapido-a1` / `rapido-b1` | 3m50s | WON_PROTECTION · 1075 pts · fim 3m50s · perdidos 9 · 113 eventos | LOST_ERP · 20 pts · fim 1m36s · perdidos 10 · 35 eventos | 6 / 3 | FINISHED |
| S2#2 | `rapido-a2` / `rapido-b2` | 4m01s | WON_PROTECTION · 1080 pts · fim 4m01s · perdidos 5 · 177 eventos | LOST_ERP · 10 pts · fim 1m24s · perdidos 10 · 78 eventos | 5 / 4 | FINISHED |

## Defeitos confirmados

_Nenhum defeito encontrado pelas regras avaliadas._

## Observações de design (funciona como codificado, mas merece decisão)

_Nenhuma._

## Sondas dirigidas (suspeitas levantadas antes da simulação)

| Sonda | Resultado | Descrição |
|---|---|---|
| K1 | não reproduzida | A partida nunca vai para FINISHED quando todas as rodadas terminam: o relogio segue correndo e a sessao segue "RUNNING" |
| K10a | não reproduzida | WebSocket aberto continua recebendo eventos depois que a sessao foi revogada (segundo login do mesmo usuario) |
| K10b | não reproduzida | Usuario desativado pelo administrador continua recebendo eventos pelo WebSocket ja aberto |
| K10c | mantida por decisão | Qualquer pessoa pode bloquear o login de outra conta por 5 minutos errando a senha dela (bloqueio direcionado) |
| K11 | mantida por decisão | Mais de 3 alertas abertos ao mesmo tempo (ondas de ate 3 somadas aos reataques de hosts cujo isolamento expirou) |
| K12 | não reproduzida | A duracao sorteada da contencao nao e reproduzivel pela seed da rodada (depende do UUID aleatorio do ativo) |
| K2 | não reproduzida | Depois do fim da rodada ainda e possivel enviar diagnostico (e pontuar +500) usando o gabarito lido no debriefing |
| K2b | não reproduzida | Rodada ja encerrada (sessao ainda em andamento) aceita diagnostico e rascunho |
| K3 | não reproduzida | Facilitador nao atribuido a partida consegue operar o ciclo de vida (pausar/retomar/cancelar) e ler os detalhes dela |
| K3c | não reproduzida | Facilitador que nao e da partida consegue CANCELA-LA |
| K4 | não reproduzida | Jogador de uma partida le placar e dados de OUTRA partida e confirma prontidao nela (ou numa partida inexistente) |
| K5 | não reproduzida | Um usuario pode ser escalado em duas equipes ao mesmo tempo |
| K7 | não reproduzida | Pausa nao gera evento por WebSocket: o HUD segue contando e so descobre a pausa ao reler o snapshot |
| K8 | não reproduzida | O snapshot expoe quais ativos estao protegidos (campo `protected`): entrega o paciente zero no instante 0 e confirma cada chute de nome de arquivo |
| K8b | mantida por decisão | A listagem de arquivos do host do paciente zero mostra o arquivo marcador |
| K9 | não reproduzida | Os logs MASS_FILE_RENAME, visiveis desde t=0, revelam a ordem e o horario exatos dos proximos ataques |
| P-REV | não reproduzida | Comando com a revisao exibida pelo snapshot e recusado como "stale" depois de um ataque suprimido |

- **K1** (S1#1): Com todas as rodadas encerradas, matches.status=FINISHED; o tempo de jogo foi de 1179060 para 1179060 ms em 65 s de parede. TerminalResolver.finishMatchIfAllRunsEnded existe (terminal-resolver.ts:57) mas nao tem chamador em apps/api/src. Efeito pratico: a sessao nunca sai de RUNNING e o scheduler segue fazendo checkpoint do relogio dela a cada segundo para sempre (a liberacao de resultados nao e afetada: ela olha o status das rodadas).
- **K10a** (S3-seguranca): O segundo login (HTTP 200) invalidou o cookie antigo (GET snapshot -> HTTP 401), mas o socket antigo parou de receber eventos (0 novos).
- **K10b** (S3-seguranca): PATCH active=false -> HTTP 200; HTTP do jogador -> 401; novos eventos no socket: 0.
- **K10c** (S3-seguranca): 6 tentativas erradas por outra pessoa -> HTTP 401,401,401,401,401,429; a vitima com a senha CORRETA -> HTTP 429; apos 5 min -> HTTP 200. Em sala de aula, um aluno poderia bloquear o login de um colega no meio da partida.
- **K11** (S1#1): Pico de alertas simultaneos: equipe A=1, equipe B=3 (cadencia padrao); uma onda inicial tem no maximo 3.
- **K12** (S4-persistencia): Mesma seed, mesmo ativo logico, ids diferentes: TTL 62489 ms vs 62489 ms. rollContainmentTtl (engine.ts) deriva a semente de `${scenarioSeed}:containment-ttl:${assetId}:${ciclo}`; usar inventoryCode no lugar de assetId tornaria a partida reproduzivel para QA/depuracao.
- **K2** (S1#1): Rodada B ja encerrada, 2 de 3 tentativas usadas. SUBMIT_DIAGNOSIS com a resposta do debriefing -> HTTP 409  (accepted=undefined); placar 55 -> 55; eventos publicados depois do fim: 0. SAVE_INVESTIGATION_DRAFT depois do fim -> HTTP 409 . Causa provavel: dispatchDraft/dispatchDiagnosis nao checam o status da run (command-dispatcher.ts:101-106).
- **K2b** (S1#1): Equipe A encerrada; SUBMIT_DIAGNOSIS -> HTTP 200 REJECTED_RUN_ENDED; SAVE_INVESTIGATION_DRAFT -> HTTP 200 REJECTED_RUN_ENDED; placar 1030 -> 1030, eventos 39 -> 39.
- **K3** (S1#1): facilitador externo: POST resume -> HTTP 403 (FORBIDDEN); GET /matches/:id -> HTTP 403; monitor -> HTTP 403; scenario-truth -> HTTP 403 (as duas ultimas SAO protegidas por atribuicao).
- **K3c** (S3-seguranca): POST cancel pelo facilitador externo -> HTTP 403; status final da partida 2: RUNNING.
- **K4** (S3-seguranca): jogador da partida 1 -> GET /matches/<partida 2>: HTTP 404; leaderboard: HTTP 404; POST ready (nao e membro): HTTP 404; POST ready em partida inexistente: HTTP 404.
- **K5** (S3-seguranca): POST /admin/teams (Equipe D incluindo quem ja esta na Equipe C) -> HTTP 409 USER_ALREADY_IN_TEAM. Esperado: 409 USER_ALREADY_IN_TEAM e a Equipe D nao ser criada.
- **K7** (S1#1): 8/8 sockets de rodadas ativas receberam MATCH_PAUSED (gameTimeMs=167083); quadros novos durante a pausa: ["MATCH_PAUSED"]. Sem o evento, CLOCK_SYNC so seria enviado na assinatura.
- **K8** (S1#1): Campo "protected" ausente nos 13 ativos do snapshot.
- **K8b** (S1#1): Arquivos visiveis no host do paciente zero: ["anotacoes.txt","contatos.csv","rafua","relatorio_mensal.xlsx"]. Mantido por decisao do produto.
- **K9** (S1#1): 0 linha(s) MASS_FILE_RENAME visiveis no instante 0; 0 coincidem com a fila de ataques planejada (offset do timestamp = firstAlertMs + posicao*alertIntervalMs).
- **P-REV** (S4-persistencia): protecao=FILE_CREATED; revisao no banco/snapshot=2, revisao que o motor usa=2; CREATE_FILE com expectedAssetRevision=2 -> FILE_CREATED. Causa: advanceRun nao persiste quando so ha mudanca de revisao/status (command-dispatcher.ts:313). Efeito: o primeiro comando da UI (que envia expectedAssetRevision) num host protegido antes do ataque e recusado com "O estado deste host mudou"; o segundo funciona.

## Cobertura: regras avaliadas

| Regra | O que garante | Avaliações | Violações |
|---|---|---|---|
| `CANCEL_BY_OWNER_WORKS` |  | 1 | 0 |
| `CHAOS_BURST_ONLY_ONE_WINS` | dois jogadores no mesmo alerta e mesmo instante: só um vence | 7 | 0 |
| `CHAOS_BURST_SCORED_ONCE` | … e a pontuação sai uma única vez | 7 | 0 |
| `CHAOS_CSRF_REQUIRED` | mutação sem token CSRF → 403 | 13 | 0 |
| `CHAOS_CSRF_WRONG_TOKEN` | mutação com CSRF errado → 403 | 13 | 0 |
| `CHAOS_DRAFT_TOO_LARGE` | rascunho > 8 KB → 400 | 24 | 0 |
| `CHAOS_EMPTY_NAME_400` | nome vazio → 400 | 33 | 0 |
| `CHAOS_ENCRYPTED_FILES_BLOCKED` | host criptografado não lista arquivos | 23 | 0 |
| `CHAOS_EVIDENCE_LIMIT_400` | mais de 50 evidências → 400 | 24 | 0 |
| `CHAOS_FILE_LIMIT_ENFORCED` | o 51º arquivo é recusado | 4 | 0 |
| `CHAOS_FOREIGN_ASSET_REJECTED` | comando em ativo de outra equipe é recusado | 81 | 0 |
| `CHAOS_FOREIGN_ASSET_UNTOUCHED` | … e o ativo da outra equipe não muda | 27 | 0 |
| `CHAOS_FOREIGN_RUN_READ_404` | ler a run de outra equipe → 404 | 185 | 0 |
| `CHAOS_FOREIGN_RUN_WRITE_404` | escrever na run de outra equipe → 404 | 37 | 0 |
| `CHAOS_HUGE_JUSTIFICATION_400` | justificativa > 1000 caracteres → 400 | 24 | 0 |
| `CHAOS_IDEMPOTENT_CONFLICT_409` | mesmo commandId com conteúdo diferente → 409 | 37 | 0 |
| `CHAOS_IDEMPOTENT_NO_NEW_EFFECT` | reenviar o mesmo comando não gera novo evento nem ponto | 47 | 0 |
| `CHAOS_IDEMPOTENT_SAME_RECEIPT` | reenviar o mesmo comando devolve o mesmo recibo | 47 | 0 |
| `CHAOS_INVALID_NAME_REJECTED` | nomes de arquivo inválidos nunca são criados | 363 | 0 |
| `CHAOS_MALFORMED_BODY_4XX` | corpo malformado/vazio → 4xx | 155 | 0 |
| `CHAOS_NO_SESSION_REJECTED` | sem sessão → recusado | 13 | 0 |
| `CHAOS_PAUSED_COMMAND_409` | comando com a partida pausada → 409 | 16 | 0 |
| `CHAOS_PAUSED_SNAPSHOT_READABLE` | o snapshot continua legível (com matchStatus=PAUSED) | 16 | 0 |
| `CHAOS_PLAYER_FORBIDDEN_ADMIN` | jogador não alcança rotas de admin/facilitador | 60 | 0 |
| `CHAOS_REJECTED_AUTH_NO_EFFECT` | requisição sem CSRF/sessão não produz efeito | 13 | 0 |
| `CHAOS_STALE_REVISION_NO_EFFECT` | revisão desatualizada é recusada sem alterar nada | 43 | 0 |
| `CHAOS_WS_BAD_JSON_ERROR` | quadro WS inválido recebe INVALID_MESSAGE | 16 | 0 |
| `CHAOS_WS_FOREIGN_SUBSCRIBE_DENIED` | assinar a run de outra equipe pelo WS é negado | 16 | 0 |
| `FINISHED_CLOCK_FROZEN` |  | 5 | 0 |
| `GATE_DEBRIEFING_OWN_TRUTH_ONLY` | o debriefing de uma equipe não contém o gabarito da outra | 10 | 0 |
| `GATE_RESULTS` | o portão de resultados só abre quando todas as rodadas terminam | 104 | 0 |
| `INV_ALERT_DEADLINE_WINDOW` | prazo do alerta = início + janela (10 s; ERP 10 s) | 225 | 0 |
| `INV_ALERT_HAS_ENCRYPT_DEADLINE` | todo ALERT tem um ENCRYPT_DEADLINE pendente no prazo certo | 3.259 | 0 |
| `INV_ALERT_TARGETABLE` | paciente zero e consoles de TI nunca recebem alerta | 225 | 0 |
| `INV_ASSET_DEADLINE_ONLY_IN_ALERT` | só o ativo em ALERT tem prazo | 168.402 | 0 |
| `INV_ASSET_REVISION_MONOTONIC` | a revisão do ativo nunca diminui | 168.402 | 0 |
| `INV_ASSET_STATE_PERSISTED` | o estado que o motor usa é o que está no banco (revisão/condição) | 7.880 | 0 |
| `INV_CONTAINED_HAS_EXPIRY_OR_MARKER` | ativo contido tem expiração pendente ou o marcador (nunca fica preso) | 17.311 | 0 |
| `INV_CONTAINED_IS_NORMAL` | ativo contido está NORMAL | 27.522 | 0 |
| `INV_CONTAINMENT_TTL_IN_RANGE` | a duração da contenção fica dentro do intervalo configurado | 150 | 0 |
| `INV_DIAGNOSIS_COOLDOWN` | ≥ 60 s de jogo entre tentativas | 7.621 | 0 |
| `INV_DIAGNOSIS_MAX_ATTEMPTS` | no máximo 3 tentativas de diagnóstico | 12.954 | 0 |
| `INV_ENCRYPT_EXACTLY_AT_DEADLINE` | a criptografia acontece exatamente no instante do prazo | 58 | 0 |
| `INV_ENCRYPTION_LOG_AT_EVENT` |  | 36.048 | 0 |
| `INV_ENCRYPTION_LOG_COUNT` |  | 12.954 | 0 |
| `INV_ENDED_HAS_TIMESTAMP` | rodada encerrada tem instante de término válido | 4.592 | 0 |
| `INV_ENDED_NO_PENDING` | rodada encerrada não deixa eventos agendados pendentes | 4.592 | 0 |
| `INV_ERP_ALERT_ONLY_AFTER_ALL_PCS_LOST` | o ERP só é alertado com os 9 PCs vulneráveis criptografados | 11 | 0 |
| `INV_EVENT_TIME_NONDECREASING` | os eventos de uma rodada nunca voltam no tempo de jogo | 1.046 | 0 |
| `INV_FILE_LIMIT` | no máximo 50 arquivos por ativo | 168.402 | 0 |
| `INV_FIREWALL_RULE_MATCHES_ISOLATION` | existe regra de firewall exatamente nos ativos ISOLATED_FW | 168.402 | 0 |
| `INV_ISOLATE_BEFORE_DEADLINE` | isolamento só é aceito antes do prazo | 164 | 0 |
| `INV_ISOLATE_POINTS` | isolamento vale 10 (firewall) ou 5 (NIC) na primeira vez e 0 depois | 164 | 0 |
| `INV_LEAK_HTTP` | nenhuma resposta HTTP a jogador contém campo proibido | 3.015 | 0 |
| `INV_LEAK_WS` | nenhum quadro WebSocket a jogador contém campo proibido | 4.534 | 0 |
| `INV_MARKED_HOST_KEEPS_CONFIG` | host com o marcador nunca perde a configuração de isolamento | 51.732 | 0 |
| `INV_MARKED_HOST_NEVER_ATTACKED` | host com o marcador nunca é atacado depois de recebê-lo | 51.732 | 0 |
| `INV_NO_EVENT_AFTER_RUN_ENDED` | nenhum evento é publicado depois de RUN_ENDED | 1.046 | 0 |
| `INV_NOTHING_OVERDUE_AFTER_TICK` | após cada tick não sobra trabalho vencido que gere eventos | 7.880 | 0 |
| `INV_PHASE_ALERT_FROM_NORMAL` | sequência de estados: alerta só começa em ativo normal | 225 | 0 |
| `INV_PHASE_ENCRYPT_FROM_ALERT` | sequência de estados: criptografia só a partir de ALERT | 58 | 0 |
| `INV_PHASE_ISOLATE_FROM_ALERT` | sequência de estados: isolamento só a partir de ALERT | 164 | 0 |
| `INV_PHASE_REMOVE_FROM_CONTAINED` | sequência de estados: remoção só de ativo contido | 150 | 0 |
| `INV_REMOVED_METHOD_MATCHES` | a proteção removida é a que foi aplicada (firewall/NIC) | 150 | 0 |
| `INV_RUN_ENDED_EVENT_MATCHES` | o status da rodada é o mesmo do evento RUN_ENDED | 4.592 | 0 |
| `INV_RUN_ENDED_ONCE` | RUN_ENDED é publicado uma única vez | 10 | 0 |
| `INV_SCHEDULED_STATUS_PERSISTED` | eventos agendados resolvidos são gravados como tal | 7.880 | 0 |
| `INV_SCHEDULER_NO_EXCEPTION` | o scheduler nunca engole exceção em advanceRun | 6.477 | 0 |
| `INV_SCORE_CONTAINMENT_ONCE` | contenção pontua no máximo uma vez por ativo | 12.954 | 0 |
| `INV_SCORE_DIAGNOSIS_CORRECT_ONCE` | o diagnóstico correto (+500) pontua uma vez | 12.954 | 0 |
| `INV_SCORE_EVENT_RUNNING_TOTAL` | SCORE_CHANGED.newScore acompanha o total acumulado | 64 | 0 |
| `INV_SCORE_NONDECREASING` | o placar nunca diminui | 12.954 | 0 |
| `INV_SCORE_PROTECTION_WIN_ONCE` | o marco de proteção (+500) ocorre uma vez | 12.954 | 0 |
| `INV_SCORE_SUM` | placar da equipe = soma de score_events | 12.954 | 0 |
| `INV_SEQ_GAPLESS` | a sequência pública de eventos de cada rodada não tem buracos nem repetições | 1.046 | 0 |
| `INV_SEQ_LAST_MATCHES` | last_sequence da rodada é igual ao último evento gravado | 12.954 | 0 |
| `INV_TERMINAL_LOST_ERP_REASON` | LOST_ERP só com o ERP criptografado | 775 | 0 |
| `INV_TERMINAL_TIMEOUT_AT_DURATION` | TIMEOUT só na duração configurada | 18 | 0 |
| `INV_TERMINAL_WIN_HAS_SCORES` | vitória registra os 500 + 500 pontos | 3.799 | 0 |
| `INV_TERMINAL_WIN_REQUIREMENTS` | vitória exige marcador em todos os sobreviventes, marcador da equipe e diagnóstico | 3.799 | 0 |
| `INV_TIME_FROZEN_WHEN_PAUSED` | o tempo de jogo fica parado durante a pausa | 375 | 0 |
| `INV_TIME_MONOTONIC` | o tempo de jogo nunca anda para trás | 6.477 | 0 |
| `INV_UNTARGETABLE_UNTOUCHED` | paciente zero e consoles de TI nunca são atacados nem isolados | 38.862 | 0 |
| `INV_WS_PARITY_COMPLETE` | o que o WebSocket entregou = o que está gravado | 40 | 0 |
| `INV_WS_PAYLOAD_EQUALS_DB` | payload entregue pelo WebSocket = payload gravado | 40 | 0 |
| `INV_WS_TEAM_ISOLATION` | jogador nunca recebe quadro de outra equipe | 4.534 | 0 |
| `LIFECYCLE_DOUBLE_PAUSE_409` | pausar uma partida já pausada → 409 | 5 | 0 |
| `LIFECYCLE_PAUSE_OK` | pausar devolve o tempo de jogo correto | 5 | 0 |
| `LIFECYCLE_RESUME_OK` | retomar funciona | 5 | 0 |
| `ORACLE_COMMAND_RESULT` | o resultado de cada comando bate com o calculado independentemente do banco | 963 | 0 |
| `PAUSE_EVENT_DELIVERED` |  | 32 | 0 |
| `PAUSE_FREEZES_GAME_TIME` | a pausa congela o tempo de jogo | 5 | 0 |
| `PAUSE_PRESERVES_DEADLINE` | a pausa preserva prazo e estado do alerta em curso | 5 | 0 |
| `RESTART_ASSETS_PRESERVED` | o estado dos ativos é preservado no reinício | 5 | 0 |
| `RESTART_DOWNTIME_NOT_COUNTED` | a indisponibilidade não é descontada do tempo de jogo | 5 | 0 |
| `RESTART_GAME_TIME_PRESERVED` | o tempo de jogo é preservado no reinício | 5 | 0 |
| `RESTART_MATCH_PAUSED` | após reiniciar o servidor a partida volta PAUSED | 5 | 0 |
| `RESTART_PENDING_PRESERVED` | a fila de eventos pendentes é preservada no reinício | 5 | 0 |
| `RESTART_RESUME_OK` | o facilitador retoma a partida depois do reinício | 5 | 0 |
| `RESTART_SCORES_PRESERVED` | os placares são preservados no reinício | 5 | 0 |
| `RESTART_SESSION_SURVIVES` | as sessões dos jogadores sobrevivem ao reinício | 40 | 0 |
| `RESUME_EVENT_DELIVERED` |  | 32 | 0 |
| `SECOND_MATCH_STARTS` |  | 1 | 0 |
| `SIEM_LOGS_OK` | o endpoint de logs responde 200 aos jogadores | 55 | 0 |
| `WAVE_PLAN_VALID` |  | 10 | 0 |
| `WS_STALE_CURSOR_RESNAPSHOT` | cursor muito antigo → resnapshot-required | 5 | 0 |

## Estatísticas

**alertas simultaneos (S1#1)**

| Item | Valor |
|---|---|
| equipe A | 1 |
| equipe B | 3 |

**ondas sorteadas (S1#1)**

| Item | Valor |
|---|---|
| equipe A: 1-1-1-2-3-1 | 1 |
| equipe B: 1-1-2-3-2 | 1 |

**caos**

| Item | Valor |
|---|---|
| ativo de outra equipe (comando) | 27 |
| comandId reutilizado com outro conteudo | 37 |
| comando duplicado (mesmo conteudo) | 47 |
| consoles de TI como alvo | 21 |
| conter host saudavel | 41 |
| corpo malformado / vazio | 31 |
| host criptografado como alvo | 26 |
| limite de 50 arquivos | 4 |
| nomes de arquivo invalidos | 33 |
| payloads grandes | 24 |
| quadros WebSocket invalidos | 16 |
| rajada simultanea no mesmo alerta | 53 |
| revisao desatualizada | 47 |
| rotas de admin como jogador | 5 |
| run de outra equipe (leitura/escrita) | 37 |
| sem CSRF / sem cookie | 13 |

**comandos**

| Item | Valor |
|---|---|
| CREATE_FILE -> FILE_CREATED | 231 |
| CREATE_FILE -> HTTP 400 | 33 |
| CREATE_FILE -> HTTP 409 | 21 |
| CREATE_FILE -> REJECTED_ENCRYPTED | 23 |
| CREATE_FILE -> REJECTED_FILE_LIMIT | 4 |
| CREATE_FILE -> REJECTED_INVALID_NAME | 378 |
| CREATE_FILE -> REJECTED_NOT_TARGETABLE | 42 |
| CREATE_FILE -> REJECTED_STALE_REVISION | 43 |
| CREATE_FILE -> REJECTED_WRONG_TEAM | 27 |
| DISABLE_NIC -> CONTAINED | 55 |
| DISABLE_NIC -> HTTP 409 | 37 |
| DISABLE_NIC -> REJECTED_ENCRYPTED | 30 |
| DISABLE_NIC -> REJECTED_NOT_TARGETABLE | 42 |
| DISABLE_NIC -> REJECTED_OUT_OF_WINDOW | 58 |
| DISABLE_NIC -> REJECTED_WRONG_TEAM | 27 |
| FIREWALL_BLOCK -> CONTAINED | 102 |
| FIREWALL_BLOCK -> HTTP 409 | 50 |
| FIREWALL_BLOCK -> REJECTED_ENCRYPTED | 2 |
| FIREWALL_BLOCK -> REJECTED_NOT_TARGETABLE | 42 |
| FIREWALL_BLOCK -> REJECTED_OUT_OF_WINDOW | 46 |
| FIREWALL_BLOCK -> REJECTED_TARGET_IP_MISMATCH | 8 |
| FIREWALL_BLOCK -> REJECTED_WRONG_TEAM | 27 |
| SAVE_INVESTIGATION_DRAFT -> DRAFT_SAVED | 5 |
| SAVE_INVESTIGATION_DRAFT -> HTTP 400 | 24 |
| SUBMIT_DIAGNOSIS -> DIAGNOSIS_CORRECT | 5 |
| SUBMIT_DIAGNOSIS -> DIAGNOSIS_INCORRECT | 11 |
| SUBMIT_DIAGNOSIS -> HTTP 400 | 48 |
| SUBMIT_DIAGNOSIS -> HTTP 409 | 3 |
| SUBMIT_DIAGNOSIS -> REJECTED_COOLDOWN | 12 |

**bots**

| Item | Valor |
|---|---|
| A1: alvo ja resolvido, nao agiu | 32 |
| A2: alvo ja resolvido, nao agiu | 70 |
| B1: alvo ja resolvido, nao agiu | 74 |
| B2: alvo ja resolvido, nao agiu | 70 |

**investigacao**

| Item | Valor |
|---|---|
| vetor deduzido | 5 |

**diagnostico**

| Item | Valor |
|---|---|
| apressado: REJECTED_COOLDOWN | 6 |
| correto: DIAGNOSIS_CORRECT | 5 |
| correto: REJECTED_COOLDOWN | 4 |
| impaciente: DIAGNOSIS_INCORRECT | 3 |
| impaciente: REJECTED_COOLDOWN | 2 |
| palpite 1: DIAGNOSIS_INCORRECT | 3 |
| palpite 2: DIAGNOSIS_INCORRECT | 3 |
| primeiro palpite: 409 | 3 |
| primeiro palpite: DIAGNOSIS_INCORRECT | 2 |

**alertas simultaneos (S1#2)**

| Item | Valor |
|---|---|
| equipe A | 3 |
| equipe B | 3 |

**ondas sorteadas (S1#2)**

| Item | Valor |
|---|---|
| equipe A: 3-3-1-2 | 1 |
| equipe B: 2-1-2-1-3 | 1 |

**alertas simultaneos (S1#3)**

| Item | Valor |
|---|---|
| equipe A | 2 |
| equipe B | 5 |

**ondas sorteadas (S1#3)**

| Item | Valor |
|---|---|
| equipe A: 2-2-1-3-1 | 1 |
| equipe B: 1-2-2-3-1 | 1 |

**alertas simultaneos (S2#1)**

| Item | Valor |
|---|---|
| equipe A | 6 |
| equipe B | 3 |

**ondas sorteadas (S2#1)**

| Item | Valor |
|---|---|
| equipe A: 2-3-2-2 | 1 |
| equipe B: 3-3-2-1 | 1 |

**alertas simultaneos (S2#2)**

| Item | Valor |
|---|---|
| equipe A | 5 |
| equipe B | 4 |

**ondas sorteadas (S2#2)**

| Item | Valor |
|---|---|
| equipe A: 3-1-1-1-2-1 | 1 |
| equipe B: 2-3-3-1 | 1 |

## Limites desta simulação

- Cobre a **lógica do jogo e a API** (HTTP + WebSocket + banco). **Não** cobre a interface React: o aviso de proteção removida e o formulário do SIEM foram verificados à parte, em navegador real.
- O relógio é **falso** (só `Date`): prazos e fronteiras são exatos, mas **latência real, jitter de rede e carga** não são medidos (há o teste de carga em `scripts/load-test.mjs`).
- Os jogadores são **bots com atrasos humanos sorteados por seed**; pessoas reais clicam em ordens e tempos que os bots não imitam. Com as mesmas seeds a execução é **idêntica** (ids determinísticos só nos testes).
- Um servidor, um processo: não há teste de múltiplas instâncias (o produto exige instância única).
- As sondas K confirmam ou descartam suspeitas **levantadas antes** da simulação; regras que ninguém imaginou só aparecem se algum invariante genérico as cobrir.

