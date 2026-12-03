# ACME Ransomware Arena

Exercício de mesa (*tabletop*) multiusuário para treinar resposta a incidentes de ransomware. Equipes competem, cada uma no seu próprio escritório virtual da empresa fictícia ACME, para conter ataques, investigar logs e descobrir como interromper o ransomware antes que o servidor ERP seja criptografado.

Estética pixel art dos anos 1980, rodadas de até 20 minutos e placar compartilhado entre as equipes.
> Tela de Login
<img width="1356" height="633" alt="image" src="https://github.com/user-attachments/assets/227c75d5-5910-454c-af1d-81944963d947" />

> Tela do jogo
<img width="1468" height="713" alt="image" src="https://github.com/user-attachments/assets/6c5a762f-37b0-45cc-9eb0-276a9b076a2e" />

> Host marcado me amarelo indicando que o ataque começou e a equipe tem 10 segundos para agir
> <img width="1464" height="702" alt="image" src="https://github.com/user-attachments/assets/2824a3d4-6873-4cc4-b804-a15fa00fcfee" />

> Host marcado em vermelho indicando que foi contaminado por ransomware
<img width="1469" height="710" alt="image" src="https://github.com/user-attachments/assets/9c435786-7027-4183-910c-db0caa64c651" />

> **Tudo é simulado.** Não há malware real, criptografia real, execução de comandos na máquina do participante nem integração com firewall ou rede de verdade. Todas as ações alteram apenas o estado do simulador.

## Como funciona

- Cada equipe recebe um escritório com 10 PCs (financeiro, contabilidade, RH, secretaria), um servidor ERP e uma sala de TI com firewall e SIEM.
- Máquinas ameaçadas começam a piscar: a equipe tem **10 segundos** para isolá-las, pelo firewall (10 pontos) ou desligando a placa de rede (5 pontos). Sem resposta, a máquina é criptografada.
- O isolamento expira depois de um tempo e a máquina pode ser atacada de novo: conter ganha tempo, mas não resolve.
- Pelos logs do SIEM, a equipe investiga qual foi o **paciente zero** e o **vetor de entrada** (phishing, pendrive contaminado ou software pirata). Diagnóstico correto vale 500 pontos.
- Existe uma fraqueza no ataque. Aplicar a proteção em todas as máquinas ainda não criptografadas vale 500 pontos. A equipe vence quando a proteção estiver completa **e** o diagnóstico estiver correto.
- Se todas as máquinas de negócio caírem, o ERP vira o alvo. Se ele for criptografado, a equipe perde.
- Um facilitador cria as equipes e as sessões e acompanha tudo por um painel de monitoramento.

As regras completas, sem spoilers e prontas para entregar aos jogadores, estão em [COMO_JOGAR.md](COMO_JOGAR.md).

> **Aviso de spoiler:** este repositório contém o gabarito do jogo, no código e na documentação (`ACME_Ransomware_Arena_Especificacao.md`, `specs/`, `apps/api/src/scenarios/` e `tests/`). Se você vai jogar, não leia. Se vai facilitar, não compartilhe o repositório com os participantes antes da partida.

## Subindo com Docker (recomendado)

Pré-requisito: Docker com Docker Compose.

```bash
git clone https://github.com/edenilsonoliver/ransomwarearena.git
cd ransomwarearena
docker compose up --build -d
docker compose logs -f
```

Acesse <http://localhost:3000>.

Na primeira execução, com o banco vazio, o serviço cria o administrador `admin` e mostra uma **senha temporária uma única vez nos logs**. Ela precisa ser trocada no primeiro acesso. Para definir a senha você mesmo, use `ACME_BOOTSTRAP_PASSWORD` (mínimo de 10 caracteres).

Os dados ficam no volume `arena-data`, em SQLite. Um `docker compose down` mantém os dados; `docker compose down -v` apaga tudo.

### Jogando em rede local

Por padrão o cookie de sessão é `Secure` e só as origens `localhost` são aceitas. Para os participantes acessarem pelo IP da sua máquina via HTTP, ajuste no `docker-compose.yml`:

```yaml
ACME_COOKIE_SECURE: 'false'
ACME_ALLOWED_ORIGINS: 'http://192.168.0.10:3000'   # o endereço que os jogadores vão usar
```

Para uso fora de um laboratório, coloque o serviço atrás de um proxy reverso com HTTPS e mantenha `ACME_COOKIE_SECURE` como `true`.

## Desenvolvimento local

Pré-requisito: Node.js 22 (mínimo 20.11). Algumas dependências são nativas (`better-sqlite3`, `@node-rs/argon2`) e podem exigir ferramentas de compilação.

```bash
npm install
npm run build
npm run dev:api    # API + WebSocket em http://localhost:3000
npm run dev:web    # frontend Vite em http://localhost:5173
```

| Comando | O que faz |
|---|---|
| `npm test` | Testes unitários e de integração (Vitest) |
| `npm run test:e2e` | Testes end-to-end (Playwright) |
| `npm run typecheck` | Verificação de tipos |
| `npm run lint` | ESLint |

## Configuração

| Variável | Padrão | Descrição |
|---|---|---|
| `PORT` | `3000` | Porta HTTP |
| `ACME_DB_PATH` | `data/arena.sqlite` | Arquivo do banco SQLite (use disco local, não compartilhamento de rede) |
| `ACME_WEB_DIST` | `apps/web/dist` | Build do frontend servida pela API |
| `ACME_COOKIE_SECURE` | `true` | `false` para permitir login via HTTP fora de `localhost` |
| `ACME_ALLOWED_ORIGINS` | `http://localhost:3000,http://localhost:5173` | Origens aceitas, separadas por vírgula |
| `ACME_BOOTSTRAP_LOGIN` | `admin` | Login do primeiro administrador |
| `ACME_BOOTSTRAP_PASSWORD` | gerada | Senha inicial do administrador (mínimo de 10 caracteres) |
| `ACME_LOG_LEVEL` | `info` | Nível de log |

Só um processo pode usar o mesmo banco por vez: o motor do jogo (scheduler) é autoritativo e roda em instância única.

## Estrutura

```
apps/api            API Fastify, WebSocket, motor do jogo e cenários
apps/web            Frontend React (Vite)
packages/contracts  Esquemas e tipos compartilhados entre API e web
db/migrations       Migrations SQLite
tests               Testes unitários, de integração, E2E e simulação
docs                Arquitetura e operação (backup/restore, carga, simulação)
specs               Especificação, plano, modelo de dados e contratos
```

Para mais detalhes, veja [docs/architecture.md](docs/architecture.md).

## Aviso

O nome da proteção usado no jogo é uma convenção fictícia. Ele **não** protege contra nenhuma família real de ransomware. Impedir a criptografia neste cenário também não equivale a erradicar uma intrusão real; use o debriefing para deixar isso claro aos participantes.

## Licença

[MIT](LICENSE)
