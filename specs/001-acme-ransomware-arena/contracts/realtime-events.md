# Contract: Eventos de Tempo Real (WebSocket)

WebSocket difunde apenas eventos já confirmados pelo servidor (commit-then-publish); comandos de jogo sempre usam HTTP (ver `command-envelope.md`). Inscrições em canal são revalidadas pelo servidor — o cliente nunca escolhe um canal arbitrário sem verificação de vínculo com a própria run/match.

## Envelope de evento público

```json
{
  "eventId": "uuid-do-evento",
  "sequence": 42,
  "runId": "uuid-da-rodada",
  "type": "ASSET_ALERT_STARTED",
  "gameTimeMs": 120000,
  "payload": { "assetId": "uuid-do-ativo", "deadlineGameMs": 135000 }
}
```

## Tipos de evento

| type | Quando ocorre | Conteúdo do payload |
|---|---|---|
| `RUN_STARTED` | Início atômico da rodada da equipe | snapshot inicial resumido |
| `ASSET_ALERT_STARTED` | Um ativo entra em janela de alerta | `assetId`, `deadlineGameMs` |
| `ASSET_ISOLATED` | Contenção confirmada (firewall ou NIC) | `assetId`, `method`, `pointsAwarded` |
| `ASSET_PROTECTION_REMOVED` | O agente malicioso desfez a contenção (firewall ou NIC) de um ativo sem marcador; ele voltou a ser alvo | `assetId`, `method` (`FIREWALL`/`NIC`) |
| `ASSET_ENCRYPTED` | Prazo expirado sem contenção/proteção | `assetId` |
| `FILE_CREATED` | Arquivo virtual criado com sucesso | `assetId`, `fileName` — **nunca** contém `isWinningFile` |
| `LOGS_AVAILABLE` | Novos registros do SIEM disponíveis | contagem/intervalo — **nunca** transmite o gabarito |
| `SCORE_CHANGED` | Qualquer evento de pontuação aplicado | `newScore`, `delta`, `reason` |
| `INVESTIGATION_UPDATED` | Rascunho de investigação alterado por um membro | `revision` |
| `DIAGNOSIS_RESULT` | Resultado de uma tentativa de diagnóstico | somente entregue à própria equipe autora |
| `RUN_ENDED` | Condição terminal atingida | `status` (`WON_PROTECTION`/`LOST_ERP`/`TIMEOUT`), `lostAssetsCount` |
| `MATCH_PAUSED` / `MATCH_RESUMED` | O facilitador pausou/retomou a sessão (também gravado na recuperação após reinício do servidor, como `MATCH_PAUSED`). Enviado a cada rodada **ativa**, numerado e presente no replay; o HUD para/volta a contar na hora | — (o `gameTimeMs` do envelope é o tempo congelado/retomado) |
| `CLOCK_SYNC` | Sincronização periódica de relógio | `gameTimeMs`, `serverTimeUtc` |
| `PRESENCE_CHANGED` | Conexão/desconexão de colega de equipe | `userId`, `connected` |

## Regras de confidencialidade

- `LOGS_AVAILABLE` informa apenas que existem novos registros — nunca antecipa conteúdo ou classificação de pista.
- O snapshot **não** tem campo que classifique ativos como "protegidos" (entregaria o paciente zero no início e confirmaria cada chute de nome de arquivo). A listagem de arquivos de um host continua mostrando seus arquivos, inclusive o de proteção do paciente zero.
- `ASSET_PROTECTION_REMOVED` só é emitido para ativos sem o marcador; a ausência do evento para um ativo contido não confirma o marcador (a contenção pode apenas não ter expirado ainda).
- Uma conexão WebSocket é encerrada pelo servidor com o código `4401` assim que a sessão do usuário é revogada (novo login, logout, troca de senha) ou a conta é desativada; o cliente para de reconectar e volta ao login.
- `FILE_CREATED` informa a operação e o ativo, nunca um campo indicando se aquele nome é a solução.
- `DIAGNOSIS_RESULT` só é entregue no canal privado da equipe autora da tentativa.
- Canais de placar (`leaderboard`) recarregam apenas classificação e estado — nunca logs ou gabarito de qualquer equipe.

## Reconexão e replay

1. Ao conectar ou reconectar, o cliente obtém via `GET /runs/:runId/snapshot` um snapshot com sequência `S` e o relógio/estado autorizado.
2. O cliente assina eventos com `sequence > S`; o servidor faz replay do intervalo retido para fechar a corrida entre o snapshot e a assinatura.
3. Se o cursor do cliente for antigo demais (fora da janela de retenção), o servidor exige um novo snapshot completo.
4. Eventos já processados (mesmo `eventId`/`sequence`) são ignorados pelo cliente — nunca duplicam som, pontuação ou efeito visual.
5. A contagem regressiva é animada localmente entre sincronizações (`CLOCK_SYNC`); o cliente nunca confirma otimisticamente uma pontuação ou isolamento antes do commit do servidor — o estado "Reconectando" é exibido até o snapshot ser restabelecido, e somente então novas mutações são habilitadas.
6. A perda do canal de socket não invalida uma ação HTTP já confirmada; reconectar e buscar snapshot é suficiente para resolver o estado.
