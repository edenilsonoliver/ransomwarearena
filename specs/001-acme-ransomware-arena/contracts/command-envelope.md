# Contract: Envelope de Comando

Todo comando de jogo é despachado via `POST /runs/:runId/commands` com o envelope abaixo.

```json
{
  "commandId": "uuid-do-comando",
  "type": "FIREWALL_BLOCK",
  "assetId": "uuid-do-ativo",
  "expectedAssetRevision": 3,
  "payload": { "targetIp": "10.10.30.13" }
}
```

## Tipos de comando permitidos

| type | Uso | payload esperado |
|---|---|---|
| `FIREWALL_BLOCK` | Criar e ativar regra de bloqueio contra um host em alerta | `{ targetIp }` |
| `DISABLE_NIC` | Desativar a placa de rede de um host em alerta | `{}` |
| `CREATE_FILE` | Criar um arquivo virtual em um ativo não criptografado | `{ name }` |
| `SAVE_INVESTIGATION_DRAFT` | Salvar rascunho compartilhado do diagnóstico (com debounce no cliente) | `{ draft }` |
| `SUBMIT_DIAGNOSIS` | Enviar tentativa formal de diagnóstico | `{ patientZeroAssetId, vector, evidenceIds[], justification }` |

## Resposta

```json
{
  "accepted": true,
  "commandId": "uuid-do-comando",
  "result": "CONTAINED",
  "pointsAwarded": 10,
  "assetRevision": 4,
  "sequence": 43
}
```

- `result` é um código explícito por tipo de comando (ex.: `CONTAINED`, `REJECTED_OUT_OF_WINDOW`, `REJECTED_WRONG_TEAM`, `FILE_CREATED`, `DIAGNOSIS_CORRECT`, `DIAGNOSIS_INCORRECT`).
- `pointsAwarded` reflete apenas os pontos concedidos por **esta** chamada (0 se nenhum).
- `assetRevision` é retornado quando o comando afeta um ativo específico.
- `sequence` é a sequência pública atual de eventos de domínio da run, permitindo ao cliente saber se está sincronizado.
- O ator é sempre inferido da sessão autenticada — nunca aceito no payload.

## Regras de idempotência

1. Hash do `payload` deve corresponder ao recibo (`command_receipts`) já armazenado para o mesmo `(run_id, commandId)`.
2. Reenvio com o **mesmo** `commandId` e o **mesmo** conteúdo → retorna a resposta original armazenada, sem executar novamente, mesmo após o encerramento da rodada.
3. Reenvio com o **mesmo** `commandId` e conteúdo **diferente** → rejeitado como conflito (`409`).
4. `expectedAssetRevision`, quando aplicável, só bloqueia comandos referentes ao mesmo ativo desatualizado — nunca bloqueia comandos independentes em outros ativos por causa de uma revisão global obsoleta.

## Regras de avaliação temporal

- Antes de avaliar qualquer comando, o motor avança ao tempo autoritativo de processamento.
- Um evento com deadline `<= agora` vence o comando: uma ação recebida exatamente no milissegundo do deadline já é considerada tardia.
- Em caso de empate entre eventos vencidos: timeout global tem precedência sobre ações de jogador; deadline de criptografia tem precedência sobre um comando recebido no mesmo instante.
