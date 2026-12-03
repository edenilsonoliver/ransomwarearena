# Contract: REST API

Prefixo comum: `/api`. Toda rota de alteração exige autenticação e proteção CSRF, exceto o próprio fluxo de login. `runId` é sempre revalidado contra a associação real do usuário autenticado — nunca confiado apenas por vir da URL.

Códigos de erro comuns: `400` entrada inválida, `401` sem sessão, `403` sem permissão, `404` recurso indisponível, `409` estado alterado/rodada encerrada/ação fora de janela, `429` limite excedido. Erros nunca incluem stack trace nem qualquer dado de gabarito.

## Autenticação

| Método e rota | Uso | Notas de contrato |
|---|---|---|
| `POST /auth/login` | Autenticar e emitir cookie de sessão | Defesa própria contra força bruta (rate limit por conta/origem) |
| `POST /auth/logout` | Revogar sessão | Idempotente |
| `GET /auth/me` | Identidade, papel e associações autorizadas | Nunca retorna password_hash |
| `POST /auth/change-password` | Trocar senha e revogar outras sessões | Exigido quando `must_change_password = true` |

## Administração

| Método e rota | Uso |
|---|---|
| `GET/POST /admin/users` | Listar/criar contas (papel Administrador) |
| `PATCH /admin/users/:id` | Alterar/desativar conta |
| `POST /admin/users/:id/reset-password` | Emitir senha temporária com troca obrigatória |
| `GET/POST /admin/teams` | Listar/criar equipes |
| `PATCH /admin/teams/:id` | Alterar equipe e membros. Um usuário integra no máximo UMA equipe ativa: incluí-lo em outra enquanto ele consta numa equipe ativa → `409 USER_ALREADY_IN_TEAM` (a criação de equipe com membros é tudo-ou-nada) |

## Sessões (Matches)

| Método e rota | Uso |
|---|---|
| `GET/POST /matches` | Listar as sessões do próprio usuário (jogador: a sua; facilitador: as sob sua responsabilidade; admin: todas) / criar sessão (Facilitador+; o criador passa a ser responsável por ela) |
| `GET /matches/:id` | Metadados e lobby autorizado. Jogador de fora → 404; facilitador não atribuído → 403 |
| `POST /matches/:id/ready` | Confirmar leitura das regras/prontidão — só de quem integra a sessão (sessão inexistente ou alheia → 404) |
| `POST /matches/:id/start` | Iniciar — único e atômico; requer ≥2 equipes elegíveis. Facilitador atribuído ou admin |
| `POST /matches/:id/pause` | Pausar todas as equipes; auditado; gera `MATCH_PAUSED` nas rodadas ativas. Facilitador atribuído ou admin |
| `POST /matches/:id/resume` | Retomar todas as equipes; auditado; gera `MATCH_RESUMED`. Facilitador atribuído ou admin |
| `POST /matches/:id/cancel` | Cancelar com motivo auditado; `CANCELLED` não entra no ranking. Facilitador atribuído ou admin |
| `GET /matches/:id/leaderboard` | Pontuação/estado geral, sem gabarito nem dados de outra equipe. Mesma visibilidade de `GET /matches/:id` |
| `GET /matches/:id/results` | Resultado final e debriefing — só após encerramento global |
| `GET /admin/matches/:id/monitor` | Acompanhamento privado do facilitador. Cada rodada traz `endedAtGameMs` (tempo de jogo do fim, `null` em andamento): o modo telão usa esse campo para destacar a equipe que concluiu o desafio antes do tempo |

## Rodadas (Runs) — escopo da própria equipe do usuário autenticado

| Método e rota | Uso |
|---|---|
| `GET /runs/:runId/snapshot` | Estado público atual da própria equipe (usado em reconexão) |
| `GET /runs/:runId/assets/:assetId` | Detalhes autorizados de um ativo (hostname, IP, usuário fictício, condição, conectividade) |
| `GET /runs/:runId/assets/:assetId/files` | Arquivos visíveis do desktop, se o ativo for acessível (não criptografado) |
| `POST /runs/:runId/commands` | Despachar ação validada e idempotente (ver `command-envelope.md`) |
| `GET /runs/:runId/logs` | Logs do SIEM disponíveis, com filtros e paginação de 50 linhas |
| `GET /runs/:runId/investigation` | Rascunho compartilhado e tentativas de diagnóstico da própria equipe |

## Tempo real

| Método e rota | Uso |
|---|---|
| `GET /ws` | Upgrade autenticado; assinatura de canais revalidada pelo servidor (o cliente não escolhe canal livremente) |

## Invariantes de contrato (aplicam-se a todas as rotas acima)

- Nenhuma rota pública aceita `points`, `isCorrect`, `hasWon` ou qualquer horário declarado pelo cliente como autoridade — esses valores são sempre calculados no servidor.
- DTOs de resposta usam allowlist de campos por papel: um `Jogador` nunca recebe `PrivateScenario`, fila de eventos futuros ou gabarito de outra equipe, mesmo em rotas de administração às quais não tenha acesso.
- Rotas administrativas (`/admin/*`) são fisicamente separadas das rotas de jogo e retornam DTOs distintos — nunca reaproveitar o mesmo serializador entre visão de Facilitador/Administrador e visão de Jogador.
