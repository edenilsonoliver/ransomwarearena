  # ACME Ransomware Arena

Especificação funcional e técnica para implementação por agentes de desenvolvimento.

**Versão:** 1.0 · **Data:** 28/09/2026 · **Idioma:** português do Brasil

**Entrega pretendida:** aplicação web multiusuário, persistente, com competição entre equipes e simulação visual de resposta a ransomware. Este documento especifica o produto; não representa software já implementado ou validado em produção.

> **Documento reservado ao facilitador e aos desenvolvedores. Contém o gabarito.** Não publicar este Markdown, os cenários privados ou os testes com respostas no bundle do frontend. A seção 9 contém o texto próprio para os jogadores.

## 1. Visão do produto

Os participantes integram equipes de resposta a incidentes da empresa fictícia ACME. Cada equipe recebe uma instância independente do mesmo escritório. Em até 20 minutos, deve conter tentativas de criptografia, investigar os logs, identificar o primeiro host utilizado pelo atacante e o vetor de entrada, e descobrir uma fraqueza que interrompe o ataque.

A experiência combina um mapa de escritório em pixel art dos anos 1980, desktops fictícios, firewall simulado, SIEM investigativo e pontuação compartilhada. Não há malware real, execução de comandos no dispositivo do participante, criptografia real, controle da sua placa de rede nem integração com firewall corporativo. Todas as ações alteram exclusivamente o estado do simulador.

### 1.1 Objetivos de aprendizagem

- Trabalhar em equipe sob pressão de tempo.
- Associar hostname, IP, usuário fictício e eventos de diferentes fontes.
- Escolher e executar contenção de rede.
- Distinguir ausência de criptografia de ausência de comprometimento.
- Reconstruir uma sequência causal sem depender de um alerta que já entregue a resposta.
- Entender que conter, investigar e proteger são atividades diferentes.

O uso de `RAFUA` é uma convenção fictícia deste jogo. Não apresentar esse nome como proteção real contra Petya, NotPetya ou qualquer família real de ransomware. O debriefing deve esclarecer que impedir a criptografia neste cenário não equivale a erradicar uma intrusão real.

## 2. Regras confirmadas e decisões de implementação

### 2.1 Regras confirmadas pelo solicitante

| ID | Regra obrigatória |
|---|---|
| RG-01 | Cadastrar equipes e usuários com nome, login e senha; alocar usuários em equipes. |
| RG-02 | Criar sessões competitivas com duas ou mais equipes. |
| RG-03 | Cada escritório contém 3 PCs do financeiro, 2 da contabilidade, 4 do RH e 1 da secretaria. |
| RG-04 | Sala de TI separada com terminal do analista de segurança, que abre o firewall, e terminal do SIEM. |
| RG-05 | Computadores iniciam sem criptografia aparente. Um alerta visual indica uma tentativa que será concluída em 10 segundos se não houver proteção ou contenção. |
| RG-06 | Isolamento só é permitido enquanto o computador está piscando. Firewall: 10 pontos; desativação de placa de rede: 5 pontos. |
| RG-07 | Um PC sorteado é o paciente zero: foi utilizado pelo atacante para distribuir o malware, mas não é criptografado porque contém `RAFUA`, sem extensão. |
| RG-08 | Descobrir o mecanismo e criar o arquivo nos computadores ainda saudáveis encerra a rodada da equipe com vitória e concede 500 pontos. |
| RG-09 | PCs criptografados ficam perdidos e exibem somente a tela de resgate quando abertos. |
| RG-10 | Há um servidor ERP como último alvo. Se ele for criptografado, a equipe perde. |
| RG-11 | Vetor de entrada sorteado por equipe: phishing, pendrive contaminado ou software pirata. |
| RG-12 | Acertar paciente zero e origem em um formulário concede mais 500 pontos. Não é pré-requisito da vitória pelo arquivo. |
| RG-13 | Mostrar IP, usuário e hostname ao inspecionar uma máquina. |
| RG-14 | Modal inicial obrigatório com regras, ambientado como tela de ransomware, sem revelar a solução. |
| RG-15 | Estética pixel art retrô, briefing visual elaborado por agente separado, efeitos sonoros de acerto e erro. |
| RG-16 | Duração máxima de 20 minutos; classificação competitiva por pontos. |

### 2.2 Decisões adotadas para fechar lacunas

Estas decisões são defaults de produto, não novas afirmações atribuídas ao solicitante. Implementá-las como descritas e destacá-las na documentação do projeto.

1. **ERP e paciente zero:** o ERP entra em risco quando os **nove PCs que não são o paciente zero** estiverem criptografados. O paciente zero é desconsiderado nessa condição porque nunca será criptografado. Se um desses nove PCs foi salvo, essa condição não ocorre.
2. **Alvo da proteção:** a vitória exige `RAFUA` em todos os ativos de negócio ainda não criptografados: os dez PCs de usuários e o ERP. O paciente zero já satisfaz sua parte; os dois terminais de TI ficam fora dessa verificação.
3. **Máquinas isoladas:** continuam acessíveis como consoles locais simulados. É possível criar o arquivo sem religá-las à rede.
4. **Rodadas independentes:** uma equipe terminar não encerra as outras. O campeonato fecha quando todas terminarem ou o tempo comum expirar.
5. **Equipe x campeonato:** “vitória por proteção” descreve o resultado local. A campeã da sessão é definida pelos pontos; uma vitória local não garante primeiro lugar no ranking.
6. **Pontuação única:** cada ativo só pode gerar um prêmio de contenção. Não há reconexão, remoção de proteção, remoção de regra ou recuperação de máquina criptografada no MVP.
7. **TI protegida:** firewall e SIEM permanecem disponíveis. Os terminais não são alvos e não recebem o arquivo da solução.
8. **Após o encerramento local:** ações e pontos congelam. Para obter os dois bônus, a equipe deve enviar o diagnóstico antes de aplicar o último arquivo que completa a proteção.
9. **Cadastro controlado:** o administrador cadastra participantes; não há autorregistro público no MVP.
10. **Prontidão:** o cronômetro não começa durante a leitura inicial das regras. O facilitador inicia após as equipes estarem prontas.

## 3. Stack e arquitetura

### 3.1 Escolha técnica

| Camada | Escolha | Uso |
|---|---|---|
| Linguagem | TypeScript em modo strict | Contratos consistentes entre cliente, API e motor. |
| Frontend | React + Vite | SPA para mapa, janelas, formulários e administração. |
| Visual | CSS Modules, CSS Grid, sprites PNG e HTML semântico | Pixel art sem exigir engine 3D ou física. |
| Backend | Node.js em versão LTS suportada + Fastify | API, autenticação, regras e serviço de arquivos estáticos. |
| Tempo real | `@fastify/websocket` | Difusão dos eventos confirmados pelo servidor. |
| Persistência | SQLite + `better-sqlite3`, migrations SQL | Contas, equipes, sessões, logs, ações e ranking. |
| Validação | JSON Schema do Fastify com contratos TypeScript | Validar todas as entradas e limitar os campos das respostas. |
| Senhas | Argon2id por biblioteca mantida | Armazenar hash de senha, nunca texto claro. |
| Testes | Vitest + Playwright | Motor determinístico e fluxos concorrentes no navegador. |
| Distribuição | Docker; um serviço de aplicação e volume persistente | Implantação simples em uma VM ou servidor com HTTPS. |

A recomendação é um **monólito modular com um único processo de aplicação** no MVP. Não é necessário Redis, microserviços, Kubernetes, banco externo ou LLM em tempo de execução. A aplicação serve o build do React e a API na mesma origem. O Vite é ferramenta de desenvolvimento/build; não usar seu servidor de desenvolvimento em produção.

A documentação oficial oferece suporte a TypeScript no Fastify e templates React/TypeScript no Vite [R1–R3]. O SQLite em WAL permite leitura concorrente à escrita, mas continua tendo um escritor por vez [R4]. Por isso, transações devem ser curtas, sem I/O de rede dentro delas, e a capacidade precisa ser testada.

**Meta inicial de capacidade, a validar:** 10 equipes de até 6 jogadores, 60 conexões simultâneas em uma sessão. Isso é requisito de teste, não uma garantia de desempenho. Se forem necessários múltiplos processos ou volume substancialmente maior, migrar para PostgreSQL e coordenação compartilhada antes de aumentar réplicas.

Fixar versões compatíveis no lockfile ao implementar. Não depender de tags `latest` na imagem de produção. `better-sqlite3` e Argon2 têm componentes nativos: validar a imagem de build e runtime na mesma arquitetura.

### 3.2 Módulos

- `identity`: autenticação, sessões de login, papéis e desativação de contas.
- `teams`: equipes e membros.
- `matches`: lobby, prontidão, início, pausa e encerramento.
- `engine`: estados, relógio, agendamento, condições terminais e pontuação.
- `scenarios`: sorteio, geração de evidências e gabarito privado.
- `workstations`: inspeção, desktop, placa de rede e arquivos virtuais.
- `firewall`: regras simuladas e validação de contenção.
- `siem`: logs, filtros e evidências selecionadas.
- `investigation`: submissão e avaliação do diagnóstico.
- `realtime`: autenticação de conexão, canais e sincronização.
- `results`: classificação, histórico e debriefing.
- `audit`: trilha administrativa e operacional real do aplicativo.

O motor deve ser uma biblioteca testável sem React, socket ou relógio real. Recebe estado, comando, tempo de jogo e contexto autorizado; devolve novo estado e eventos. Somente o backend possui o avaliador da solução e o gabarito.

## 4. Perfis, cadastro e sessões

### 4.1 Papéis

| Papel | Permissões |
|---|---|
| Administrador | Gerenciar contas e equipes, criar sessões, designar facilitadores, consultar históricos e configurar retenção. |
| Facilitador | Gerir apenas sessões atribuídas; iniciar, pausar globalmente, acompanhar equipes, encerrar e conduzir debriefing. Pode ver gabarito em área privada. |
| Jogador | Acessar exclusivamente sua equipe e sua rodada; interagir com todos os consoles e enviar diagnóstico. |

Papéis de “investigador”, “operador do firewall” e “coordenador” podem ser combinados verbalmente pela equipe; não restringem permissões no MVP. Jogador não controla um avatar: o mapa é um painel interativo da empresa.

### 4.2 Cadastro

Conta: nome de exibição, login único normalizado, hash de senha, papel, ativo/inativo e datas de criação/alteração. Login ignora caixa e espaços nas extremidades. Não exigir CPF, telefone ou e-mail.

Equipe: nome único, cor/ícone, membros e estado ativo. Usuário pode integrar equipes em momentos diferentes, mas só pode representar **uma equipe por sessão** e **nunca integra duas equipes ativas ao mesmo tempo** (a tentativa é recusada; o histórico de participação é preservado). Congelar a composição em `match_participants` ao iniciar para preservar histórico. Alterações cadastrais posteriores não reescrevem a partida antiga.

Administrador pode emitir senha temporária com troca obrigatória. Proibir exclusão física de usuário/equipe que rompa resultados: desativar e, quando necessário, anonimizar conforme política de retenção do organizador.

### 4.3 Ciclo da sessão

`DRAFT → LOBBY → RUNNING ↔ PAUSED → FINISHED`

`CANCELLED` é terminal administrativo, distinto de derrota. Cancelamento não entra no ranking competitivo.

1. Facilitador cria sessão com título, equipes, perfil de dificuldade e data opcional.
2. Validar no mínimo duas equipes distintas e um jogador habilitado em cada.
3. Lobby apresenta integrantes, estado da conexão, regras e botão “Li as regras e estou pronto”.
4. Todos os participantes cadastrados devem estar prontos, ou o facilitador inicia com ausentes após confirmação explícita na própria interface administrativa. Ausentes não devem impedir indefinidamente o treinamento.
5. Início único e atômico: fixa composição, gera cenários privados, define relógio e envia snapshot.
6. Jogador que entra atrasado lê o modal, mas não pausa o cronômetro já iniciado.
7. Sair, atualizar página ou perder conexão não pausa a rodada. Pausa do facilitador afeta todas as equipes igualmente e é auditada.
8. Após todas as rodadas terminarem, publicar resultados. Não revelar gabaritos a equipes que terminaram antes das demais.

## 5. Empresa fictícia e inventário

Existem **13 ativos visíveis**: 10 PCs de usuários, 2 terminais de TI e 1 ERP. IPs abaixo são rótulos de uma rede simulada, sem tentativa real de conexão. Cada equipe recebe a mesma topologia, com estado isolado pelo identificador de rodada.

| ID | Setor | Hostname | IP simulado | Usuário fictício | Papel |
|---|---|---|---|---|---|
| FIN-01 | Financeiro | ACME-FIN-01 | 10.10.10.11 | ana.lima | PC de negócio |
| FIN-02 | Financeiro | ACME-FIN-02 | 10.10.10.12 | bruno.costa | PC de negócio |
| FIN-03 | Financeiro | ACME-FIN-03 | 10.10.10.13 | carla.souza | PC de negócio |
| CTB-01 | Contabilidade | ACME-CTB-01 | 10.10.20.11 | diego.alves | PC de negócio |
| CTB-02 | Contabilidade | ACME-CTB-02 | 10.10.20.12 | elisa.rocha | PC de negócio |
| RH-01 | Recursos Humanos | ACME-RH-01 | 10.10.30.11 | fabio.melo | PC de negócio |
| RH-02 | Recursos Humanos | ACME-RH-02 | 10.10.30.12 | gabriela.luz | PC de negócio |
| RH-03 | Recursos Humanos | ACME-RH-03 | 10.10.30.13 | henrique.dias | PC de negócio |
| RH-04 | Recursos Humanos | ACME-RH-04 | 10.10.30.14 | isabela.reis | PC de negócio |
| SEC-01 | Secretaria | ACME-SEC-01 | 10.10.40.11 | joana.nunes | PC de negócio |
| TI-SEC | TI | ACME-TI-SEC | 10.10.90.10 | operador.seguranca | Console do firewall |
| TI-SIEM | TI | ACME-TI-SIEM | 10.10.90.20 | analista.siem | Console do SIEM |
| ERP-01 | Servidores | ACME-ERP-01 | 10.10.80.10 | svc.erp | Servidor de negócio |

Usuários da tabela são personagens da narrativa, não contas dos jogadores. O formulário de diagnóstico trata do usuário fictício envolvido.

Firewall e placa de rede são duas formas abstratas de isolamento. A topologia assume que o firewall simulado consegue interromper o tráfego lateral de cada ativo, inclusive sessões existentes. Não transmitir a ideia de que qualquer firewall de perímetro real conseguiria fazer isso em uma LAN plana.

## 6. Motor de jogo e estados

### 6.1 Estado de cada ativo

Separar condição visível, conectividade e artefatos virtuais; não usar um único enum que misture tudo.

```ts
type Condition = 'NORMAL' | 'ALERT' | 'ENCRYPTED';
type Connectivity = 'CONNECTED' | 'ISOLATED_FW' | 'NIC_DISABLED';
type AssetRole = 'BUSINESS_PC' | 'ERP' | 'SECURITY_CONSOLE' | 'SIEM_CONSOLE';
type RunStatus = 'ACTIVE' | 'WON_PROTECTION' | 'LOST_ERP' | 'TIMEOUT' | 'CANCELLED';

// Exclusivo do servidor: não serializar como DTO do jogador.
type PrivateScenario = {
  patientZeroAssetId: string;
  entryVector: 'PHISHING' | 'USB' | 'PIRATED_SOFTWARE';
  seed: string;
  scenarioVersion: string;
  targetOrder: string[];
  answerEvidenceIds: string[];
};
```

`hasProtectionMarker`, cadeia causal, papel do paciente zero e respostas corretas também são dados privados do motor. O cliente pode ver os arquivos de uma máquina quando abrir o explorador e as pistas publicadas no SIEM; não recebe um campo global que já classifique a proteção.

### 6.2 Estado inicial

- Todos os ativos aparecem normais, conectados e sem arquivos criptografados.
- O paciente zero é sorteado uniformemente entre os dez PCs, nunca entre TI/ERP.
- Ele já contém o arquivo virtual `C:\RAFUA` e evidências de execução do componente distribuidor.
- Nos demais PCs e no ERP o arquivo não existe.
- O componente de criptografia no paciente zero não se ativa. Distribuição prévia e criptografia são etapas distintas da narrativa.
- Logs iniciais cobrem uma janela anterior ao início da rodada, com horário coerente. “Começam zeradas” significa sem perdas ou contenções e sem criptografia; não significa ausência de histórico de investigação.

### 6.3 Cadência padrão

Perfil inicial balanceado, configurado antes da sessão e igual para todas as equipes:

| Parâmetro | Default |
|---|---|
| Tempo de rodada | 1.200 segundos de jogo ativo |
| Primeiro alerta | 45 segundos após o início |
| Intervalo entre oportunidades de alerta | 75 segundos |
| Prazo para conter cada alerta | 10 segundos exatos |
| Ataques em rajada (ondas) | O plano inicial agrupa os nove PCs em ondas de **1 a 3 ativos** que começam a ser criptografados **quase juntos, com milissegundos de diferença** (10 a 250 ms entre um e outro). O tamanho de cada onda é sorteado pela seed privada de cada equipe. Uma onda de N ativos ocupa N "casas" de 75 s, então o ritmo médio e a duração do plano não mudam |
| Alertas simultâneos | Até 3 por onda; **sem limite total**: os reataques de hosts cujo isolamento expirou também podem sobrepor a janela de outros alertas (decisão de produto) |
| Ordem dos nove PCs vulneráveis | Embaralhada por seed privada |
| Alerta final do ERP | 15 segundos após a criptografia do nono PC vulnerável |
| Prazo do ERP após começar a piscar | 10 segundos |

Sem intervenção e sem ondas (`maxAttackWaveSize = 1`), os nove alertas começam nos tempos 45, 120, 195, 270, 345, 420, 495, 570 e 645 segundos. Com ondas, os mesmos nove PCs são atacados em rajadas (por exemplo, três ativos em 45 s, um em 270 s, dois em 345 s…), sempre dentro dessas casas de 75 s. O último PC é perdido 10 s depois do seu alerta; o ERP alerta 15 s depois disso e é perdido 10 s depois. A duração máxima continua 20 minutos, mas a equipe pode perder antes.

Na criação da rodada, persistir a ordem dos nove PCs. A cada oportunidade, consumir exatamente uma posição dessa ordem. Se o host já tem o marcador válido, registrar a tentativa suprimida e não produzir alerta visível. Não antecipar o próximo slot para compensar, mantendo a cadência comparável entre equipes.

Paciente zero não entra nessa fila e não fica criptografado. O comprometimento dele é inferido por evidências, não por um ícone especial. Cada PC recebe no máximo uma janela de ataque; contenção durante essa janela é permanente nesta rodada.

### 6.4 Transições

| Origem | Evento válido | Resultado |
|---|---|---|
| Normal, conectado, sem marcador | Slot de ataque | `ALERT`, prazo `agora + 10s` |
| Normal, com marcador | Slot de ataque | Permanece normal; log de execução suprimida |
| Em alerta | Bloqueio de firewall confirmado antes do prazo | Normal + `ISOLATED_FW`; +10 uma vez |
| Em alerta | Placa desativada antes do prazo | Normal + `NIC_DISABLED`; +5 uma vez |
| Em alerta | Arquivo válido criado antes do prazo | Normal; cancela deadline; sem pontos de isolamento |
| Em alerta, sem proteção/contenção | Prazo atingido | `ENCRYPTED`; somente resgate |
| Normal ou isolado | Arquivo válido criado | Preserva conectividade e passa na verificação do marcador |
| Criptografado | Qualquer comando de alteração | Rejeitado; estado permanece perdido |

Criar um arquivo comum é permitido em qualquer ativo de negócio não criptografado, mesmo fora de alerta. A restrição de “só enquanto pisca” aplica-se à **contenção por firewall ou placa**, não à criação de arquivo.

### 6.5 ERP e condições terminais

O ERP só entra na fila final se todos os PCs com ID diferente do paciente zero estiverem `ENCRYPTED`. TI não participa desse cálculo. Isolados e protegidos contam como PCs salvos.

Se o ERP já tiver `RAFUA`, a tentativa é suprimida. Caso contrário ele pisca por 10 segundos e aceita as mesmas duas formas de isolamento ou criação do arquivo. Isolar o ERP também vale 10 ou 5 pontos, uma única vez. Se for salvo somente por isolamento, a rodada continua para investigação/proteção até o limite.

**Vitória por proteção:** todos os ativos de negócio não criptografados possuem o arquivo válido, e houve pelo menos uma criação válida feita pela equipe. A verificação considera PC em alerta como ainda não criptografado e considera isolados como saudáveis. O ERP está incluído; TI não está. Máquinas já criptografadas não precisam e não podem receber o arquivo.

Ao completar a condição: conceder 500 pontos uma vez, marcar `WON_PROTECTION`, cancelar eventos futuros e mostrar “A propagação foi interrompida. Vocês venceram esta rodada!”. Exibir também quantas máquinas foram perdidas; vitória não apaga o dano.

**Derrota:** criptografia do ERP marca `LOST_ERP` imediatamente. **Tempo:** ao atingir 1.200 segundos, se não houve resultado anterior, marcar `TIMEOUT` e preservar a pontuação. Não transformar timeout em vitória ou derrota do ERP.

### 6.6 Relógio, limites e concorrência

- O servidor é a única autoridade sobre tempo, estados e pontos.
- Usar tempo ativo em milissegundos, persistindo base temporal, pausas e deadlines. O navegador apenas anima o contador estimado.
- Antes de avaliar um comando, avançar o motor até o tempo autoritativo de processamento. Evento com deadline `<= agora` vence o comando. Logo, ação no exato milissegundo do deadline já é tardia.
- Processar eventos vencidos em ordem cronológica. Em empate: timeout global antes de ações do jogador; deadline de criptografia antes de comando recebido no mesmo instante.
- Comando, nova pontuação, evento de domínio e recibo idempotente devem entrar na mesma transação. Publicar via socket somente após commit.
- Dois jogadores agindo no mesmo host: o primeiro comando válido confirmado determina o resultado. O segundo recebe estado atualizado e não ganha pontos adicionais.
- Toda mutação tem `commandId` único e `expectedAssetRevision`, quando aplicável. Repetir o mesmo comando retorna o recibo anterior; não executar de novo. Não bloquear ações independentes em hosts diferentes por uma revisão global desatualizada.
- Reavaliar terminais depois de toda mutação e evento temporal. Caso a criptografia reduza o conjunto de sobreviventes e todos os sobreviventes já estejam protegidos, também reconhecer vitória. Derrota do ERP e timeout têm precedência se já ocorreram no avanço temporal.
- Perda de socket não invalida uma ação HTTP confirmada. Reconectar e buscar snapshot resolve o estado.

## 7. Ações nos computadores

### 7.1 Inspeção

Hover ou foco abre popover com hostname, setor, IP, usuário fictício e situação visível. No toque, usar botão “Informações”. Clicar no computador abre modal de desktop; não criar modal bloqueante apenas por hover.

Desktop de ativo não criptografado: barra com identidade do host; atalhos “Placa de rede”, “Arquivos” e “Criar arquivo”; botão fechar. Máquina isolada exibe faixa persistente “Console local — rede isolada”. O acesso local é uma abstração do jogo, sem custo de deslocamento.

### 7.2 Placa de rede

Exibir adaptador fictício `Ethernet ACME`, IP, máscara, gateway e estado. Botão “Desativar placa” só habilitado durante `ALERT`. Ao confirmar no servidor: som de sucesso, status isolado e +5. Fora de alerta, mostrar “O isolamento fica disponível durante um alerta ativo”.

Não acrescentar caixa de confirmação que consuma os 10 segundos. O clique no botão explícito já é a confirmação. Não oferecer reativação no MVP.

### 7.3 Arquivos virtuais e RAFUA

- O explorador apresenta a raiz virtual `C:\`, com arquivos fictícios comuns e os efetivamente criados naquela rodada.
- “Criar arquivo” abre campo de nome, caminho somente leitura `C:\` e botão de criação. Conteúdo é vazio; não há upload, editor de scripts ou execução.
- Nome correto: `RAFUA`, sem extensão. Aceitar `rafua`, `Rafua` etc., pela semântica case-insensitive do volume fictício.
- Não remover extensão automaticamente. `rafua.txt`, `rafua.exe`, `rafua.` e `rafua ` não atendem: nomes com espaços nas extremidades ou ponto final são rejeitados; extensões válidas podem criar arquivos comuns, sem proteção.
- Rejeitar separadores de caminho, `..`, caracteres de controle e nomes reservados do sistema virtual. Limitar a 64 caracteres e 50 arquivos criados por ativo. Nunca traduzir o caminho virtual para uma escrita no filesystem real.
- Criar o mesmo nome normalizado é idempotente. Não conceder pontos por arquivo individual.
- A UI diz “Arquivo criado”, sem identificar automaticamente que aquele nome é a solução. O resultado global só aparece ao completar a condição de vitória.
- Arquivo originalmente no paciente zero é visível no explorador dele. Não colocá-lo em um card destacado, autocomplete, dica inicial, nome de botão ou erro de validação.
- Reavaliar o marcador em tentativa de ativação, na criação e no deadline. O modelo é propositalmente simplificado: nesta simulação a criação durante os 10 segundos ainda impede a criptografia.

### 7.4 Máquina perdida

Ao abrir ativo criptografado, substituir todo o desktop por tela de resgate fictícia. Botão fechar permanece acessível. Não expor placa de rede, criação de arquivos, recuperação, pagamento real, QR code, carteira ou links externos.

Texto sugerido: “ACME // ARQUIVOS CRIPTOGRAFADOS. Esta máquina foi perdida nesta rodada. Consulte as evidências no SIEM e proteja os demais ativos.”

## 8. Firewall simulado

Acessado clicando no terminal do analista de segurança. Todos da equipe podem abrir ao mesmo tempo. O fluxo deve exigir identificar e bloquear o host, mas caber confortavelmente na janela de 10 segundos.

Formulário “Nova regra”:

| Campo | Comportamento |
|---|---|
| Nome | Gerado como `ISOLATE-<hostname>`; editável opcionalmente. |
| Alvo | IP exato digitado ou escolhido numa tabela com hostname e IP. |
| Ação | `BLOCK`, default explícito. |
| Direção | Entrada e saída, fixa no MVP. |
| Escopo | Todo tráfego do host, inclusive lateral e sessões existentes, fixo. |
| Estado | Ativa após “Criar e ativar regra”. |

Não aceitar sub-redes, wildcard, blocos gerais ou regras preventivas. O servidor valida que o IP pertence à rodada e está em alerta naquele instante. Selecionar IP de host saudável ou criptografado rejeita a ação com som curto de erro, sem penalidade de pontos. IP de TI nunca é elegível.

Regra confirmada muda conectividade, cancela criptografia pendente e concede +10. Regras ativas aparecem em tabela com host, IP, autor, horário e estado. Uma regra por host; duplicação não gera prêmio. Não simular um firewall de fabricante específico nem exigir sintaxe CLI.

## 9. Modal inicial obrigatório — texto visível ao jogador

O modal abre automaticamente na primeira entrada no lobby de cada sessão, com visual de tela de resgate fictícia. Deve declarar que é uma simulação. Não deve afirmar que uma estação específica já está criptografada nem alterar o inventário.

**Título:** `ACME SOB ATAQUE`

**Selo:** `EXERCÍCIO SIMULADO — NENHUM ARQUIVO REAL SERÁ AFETADO`

**Texto pronto para implementação:**

> Uma intrusão atingiu a ACME. Há atividade suspeita na rede, e seus arquivos correm risco. Sua equipe tem até 20 minutos para conter o ataque e investigar o que aconteceu.
>
> Quando uma máquina começar a piscar, vocês terão 10 segundos para agir. Depois disso, ela será criptografada e ficará indisponível. Os ataques podem vir em rajadas: até 3 máquinas podem começar a piscar quase ao mesmo tempo, com apenas milissegundos de diferença, e cada uma tem os seus próprios 10 segundos. Dividam as tarefas e não percam tempo.
>
> Para conter uma máquina em alerta, criem e ativem uma regra de bloqueio no firewall, acessível na sala de TI, ou abram o computador e desativem sua placa de rede.
>
> Cada isolamento pelo firewall vale 10 pontos. Pela placa de rede, 5 pontos. A mesma máquina pontua uma única vez, mesmo que seja isolada de novo. O isolamento só fica disponível durante o alerta.
>
> Isolar não resolve de vez. Depois de um tempo sorteado, que muda a cada máquina e a cada isolamento, o agente malicioso desfaz o bloqueio: um aviso aparece na tela, a máquina volta a ficar suscetível e logo em seguida pode ser atacada de novo. Fiquem atentos aos avisos.
>
> Usem o SIEM para correlacionar horários, usuários e eventos. Registrem no painel de investigação o paciente zero e a forma de entrada do ataque. Vincular evidências ao diagnóstico é opcional. Um diagnóstico correto vale 500 pontos adicionais. A equipe tem 3 tentativas, com 60 segundos de espera depois de cada erro.
>
> Há uma fraqueza neste ataque que pode ser descoberta pela investigação. A proteção correta é definitiva: uma máquina protegida deixa de ser atacada, mesmo que o isolamento dela seja desfeito. Aplicar a proteção correta a todos os PCs e ao ERP ainda não criptografados vale 500 pontos. Máquinas isoladas também precisam dessa proteção. A rodada termina com vitória quando a proteção estiver completa E o diagnóstico do SIEM estiver correto; caso contrário, segue até o fim do tempo.
>
> O ERP é o último alvo. Sua criptografia encerra a rodada com derrota. Uma estação que parece normal pode conter pistas importantes; aparência não comprova ausência de comprometimento.
>
> Os integrantes compartilham ações e pontuação em tempo real. Dividam as tarefas. O encerramento da rodada congela a pontuação.
>
> A classificação da sessão será definida pelos pontos. O tempo começa quando o facilitador iniciar a partida. Vocês podem reabrir estas regras pelo botão “Ajuda”.

Controles: checkbox de leitura, botão “Li as regras e estou pronto”, opção “Ativar sons”, ajuste de volume e “Reduzir animações”. Foco inicial no título, navegação por teclado e nenhum autoplay sonoro antes de gesto do usuário.

No lobby o modal obrigatório só é dispensado após leitura confirmada. Ao reabrir ajuda durante o jogo, pode ser fechado livremente e não pausa o relógio. Entrantes tardios recebem aviso de tempo em andamento.

**Nunca mostrar no modal:** nome `RAFUA`, caminho exato da solução, identidade do paciente zero ou vetor sorteado.

## 10. SIEM e construção das evidências

### 10.1 Interface e dados

Tabela com horário, fonte, host, usuário, tipo de evento e resumo. Filtros por intervalo, host, usuário, IP, fonte, categoria e texto. Ordenação temporal, paginação de 50 linhas e painel de detalhes. Permitir selecionar evidências e copiá-las para o painel de investigação por ID.

Busca textual é uma consulta parametrizada, não SQL livre. Escapar caracteres especiais de filtros; nunca executar regex arbitrária sem limites. Logs são texto, nunca HTML ativo.

Gerar aproximadamente 250–400 eventos iniciais por equipe, cobrindo 30 minutos fictícios, com a mesma quantidade de pistas essenciais em cada vetor. Produzir novos eventos conforme o ataque e as ações. As pistas críticas devem estar disponíveis no início; contenção não pode apagar ou impedir sua investigação.

```ts
type VisibleLog = {
  id: string;
  timestamp: string;       // ISO-8601 com timezone
  source: 'MAIL' | 'ENDPOINT' | 'USB' | 'BROWSER' | 'NETWORK' | 'FIREWALL';
  assetId: string;
  hostname: string;
  user: string;
  eventType: string;      // Taxonomia sintética do jogo
  correlationId?: string;
  sourceIp?: string;
  destinationIp?: string;
  processName?: string;
  parentProcessName?: string;
  filePath?: string;
  artifactHash?: string;
  result?: string;
  message: string;
};
```

IDs e tipos de eventos são fictícios, documentados como tal. Não atribuir números inventados a eventos oficiais do Windows, Sysmon ou produtos comerciais.

### 10.2 Estrutura causal obrigatória

Cada cenário precisa permitir provar, pela combinação dos registros:

1. Uma ação inicial atribuída ao usuário fictício do paciente zero.
2. A execução de um artefato associada àquela ação por hash, processo pai ou identificador.
3. A presença de atividade de distribuição partindo daquele host.
4. Consulta ao arquivo `C:\RAFUA` com resultado de existência naquele mesmo contexto.
5. Ausência de alteração de documentos naquele host, apesar da distribuição observada.
6. Nos demais hosts, ausência do marcador e, quando não contidos, gravações compatíveis com criptografia simulada.

Não criar log “paciente zero identificado”, “RAFUA protege” ou “a origem foi phishing”. Separar as pistas em fontes diferentes. Os identificadores de correlação podem ligar etapas, mas não podem se chamar `patient-zero`, `winning-file` ou conter o vetor como gabarito.

### 10.3 Três famílias de cenário

| Vetor | Cadeia de pistas decisivas | Ruído legítimo |
|---|---|---|
| Phishing | Entrega de mensagem externa → arquivo aberto pelo usuário → processo derivado do cliente de e-mail → mesmo hash observado na atividade do paciente zero. | E-mails comuns, anexos benignos, navegação e impressões. |
| Pendrive | Dispositivo removível montado → arquivo lido do volume removível → execução pelo usuário → hash/processo associado à distribuição. | Outros dispositivos removíveis sem execução suspeita e tarefas normais. |
| Software pirata | Download de pacote anunciado como ativador/software não autorizado → execução do instalador pelo usuário → componente derivado → distribuição. | Downloads de atualizações legítimas e instalações administrativas autorizadas. |

Em todos os cenários devem existir eventos benignos dos três canais. Um simples “há um pendrive” não resolve a investigação. A cadeia decisiva é única; não inserir uma segunda intrusão igualmente plausível. Usar somente domínios `.example` e IPs de documentação para destinos externos, sem links clicáveis ou downloads.

### 10.4 Exemplo de pistas — exclusivo dos desenvolvedores

Trecho ilustrativo de um cenário de phishing em `ACME-FIN-02`. Os nomes de processos são inventados; não há comandos executáveis.

```text
09:42:03 MAIL     host=ACME-FIN-02 user=bruno.costa
  message_id=m-18 sender=contas@fornecedor-revisao.example
  attachment=Revisao_Faturas.zip result=delivered
09:43:17 ENDPOINT host=ACME-FIN-02 user=bruno.costa
  event=file_open path=C:\Users\bruno.costa\Downloads\Revisao_Faturas\conferir.exe
  artifact_hash=<H1> parent=MailDesk.exe correlation=c-718
09:43:19 ENDPOINT host=ACME-FIN-02 user=bruno.costa
  event=process_start process=acmesync.exe artifact_hash=<H2>
  parent_hash=<H1> correlation=c-718
09:43:20 ENDPOINT host=ACME-FIN-02
  event=file_query process=acmesync.exe path=C:\RAFUA result=FOUND
  correlation=c-718
09:43:21 ENDPOINT host=ACME-FIN-02
  event=worker_exit phase=document_transform result=SKIPPED code=0
  correlation=c-718
09:43:24 NETWORK  host=ACME-FIN-02 src=10.10.10.12 dst=10.10.30.13
  event=artifact_transfer artifact_hash=<H2> result=completed
09:43:28 ENDPOINT host=ACME-RH-03
  event=file_query process=acmesync.exe path=C:\RAFUA result=NOT_FOUND
```

Expandir `<H1>` e `<H2>` para hashes sintéticos consistentes e iguais nas referências correspondentes. Gerar ramos equivalentes para USB e software pirata, com cadeia inicial diferente. A presença do nome do arquivo é intencional e investigável; a relação causal fica para a equipe deduzir.

O arquivo no paciente zero foi colocado pelo atacante antes da etapa de distribuição. Pode haver evento de criação anterior por um contexto de serviço fictício, sem explicação explícita do propósito. O programa que distribui continua atuando mesmo quando seu módulo de transformação de documentos é suprimido.

### 10.5 Coerência e disponibilidade

- Todos os logs relacionam-se ao sorteio real daquela equipe: host, IP, usuário, vetor, hashes e tempos.
- Transferências históricas explicam que tarefas já foram distribuídas. A contenção interrompe a janela simulada de ativação, sem exigir que o paciente zero continue conectado.
- Logs já ingeridos ficam no SIEM mesmo quando o host perde conectividade ou é criptografado.
- Registrar ação de contenção no próprio firewall/console; não inventar telemetria de rede enviada por host completamente isolado depois do isolamento.
- Evidências geradas após o início usam `availableAtGameMs`; o endpoint não entrega logs futuros.
- Apresentação dos logs deve incluir fuso. O cronômetro usa duração, não timezone.

## 11. Investigação e pontuação

### 11.1 Formulário “Diagnóstico do incidente”

Campos: paciente zero (um dos dez PCs), vetor (uma das três opções), usuário fictício envolvido (preenchido a partir do host), IDs de pelo menos duas evidências de fontes diferentes e justificativa curta de até 1.000 caracteres.

A correção automática dos **500 pontos** depende de paciente zero e vetor corretos. Evidências e justificativa documentam o raciocínio; o servidor valida que existem e pertencem à rodada, mas não usa LLM nem análise semântica da redação. O facilitador avalia a qualidade no debriefing. Não exigir acertar um conjunto secreto exato de IDs para pontuar.

Diagnóstico correto: +500 uma vez, bloqueio da resposta premiada e feedback “Diagnóstico confirmado”. Errado: “As evidências ainda não sustentam esse diagnóstico”, som curto, sem indicar qual campo está errado. Aplicar cooldown compartilhado de 60 segundos entre erros, máximo de 3 tentativas por equipe, para evitar testar as 30 combinações. Esses limites são defaults de balanceamento e devem constar na própria tela.

Enviar diagnóstico não encerra a rodada. Criar a proteção final pode encerrá-la antes do diagnóstico; alertar genericamente no modal de regras, sem revelar o arquivo.

### 11.2 Tabela de pontos

| Evento | Pontos | Limite |
|---|---:|---|
| Isolamento válido por firewall | 10 | Uma contenção premiada por ativo |
| Isolamento válido pela placa | 5 | Alternativa ao firewall, não cumulativa |
| Diagnóstico correto | 500 | Uma vez por equipe/rodada |
| Proteção de todos os sobreviventes | 500 | Uma vez por equipe/rodada |
| Arquivo comum ou marcador individual | 0 | Sem pontuação incremental |
| Tentativa errada, PC perdido, timeout | 0 | Sem subtração automática |

Fórmula: `10 × isolamentos_fw + 5 × isolamentos_nic + 500 × diagnostico_correto + 500 × vitoria_protecao`.

Pontuação pertence à equipe. O autor de cada ação é auditado; não criar competição individual involuntária. O placar pode ser negativo? Não: somente os eventos acima alteram pontos.

### 11.3 Classificação

Ordenar: maior pontuação → menor quantidade de ativos de negócio criptografados → menor tempo de conclusão **entre equipes que venceram por proteção**. Se apenas uma das empatadas venceu por proteção, ela leva esse desempate. Persistindo empate, compartilhar posição. Derrota rápida não ganha vantagem por tempo.

Leaderboard durante a sessão: nome, pontos e estado geral, sem gabarito ou logs das outras equipes. Resultados definitivos após todas terminarem. Histórico: melhores pontuações por equipe e sessão, sem somar rodadas ilimitadas como se fossem comparáveis; guardar versão do cenário e parâmetros de dificuldade.

## 12. Aleatoriedade justa e antifraude

- Sorteio de paciente zero e vetor por equipe com seed privada gerada no backend. Repetições entre equipes são possíveis e legítimas; não prometer exclusividade.
- Usar o mesmo calendário de ataques, volume aproximado de ruído e número de pistas essenciais para todas as equipes de uma sessão.
- Versionar templates e persistir o cenário materializado. Seed sozinha não garante replay se código e templates mudarem.
- Gabarito, fila futura de alvos e flags internas não aparecem em HTML, source maps públicos, APIs genéricas, mensagens de socket ou erros.
- Dados públicos de uma rodada nunca incluem o estado de outra. Checar associação no backend para cada consulta, comando e inscrição em canal.
- Respostas do formulário, logs e nomes de arquivos são tratados como texto não confiável.
- O endpoint não aceita `points`, `isCorrect`, `hasWon` ou horário declarado pelo navegador como autoridade.
- Não existe botão privilegiado no frontend que sozinho conceda vitória. Facilitador não altera pontos competitivos manualmente no MVP; ações administrativas ficam registradas.

## 13. Briefing visual — elaborado pelo agente de design separado

### 13.1 Identidade e planta

Criar escritório visto de cima com leve perspectiva de três quartos, inspirado em jogos dos anos 1980. Computadores, mesas, cadeiras, paredes, portas e decoração em pixel art. Usar tipografia pixelada somente nos títulos e rótulos breves; logs e formulários usam fonte sem serifa legível. Textos funcionais permanecem HTML, não imagens.

| Uso | Cor proposta |
|---|---|
| Fundo e contornos | `#151827` |
| Painéis | `#242B40` |
| Pisos e mobiliário | `#69738C` |
| Texto principal | `#F1F5FF` |
| Interação e seleção | `#59DCE8` |
| Sucesso de ação | `#79DF96` |
| Alerta e contador | `#FFD166` |
| Criptografia e erro | `#FF737D` |

Validar contraste nos componentes finais. Nunca depender somente de cores.

Mapa lógico de 960 × 640 pixels, tiles de 32 × 32, sprites em múltiplos inteiros, `image-rendering: pixelated`. Financeiro, contabilidade e RH em ilhas de mesas identificadas; secretaria próxima à entrada; TI em sala com parede e porta; ERP em pequeno espaço técnico com rack. Os 13 ativos devem ser distintos e clicáveis.

Não implementar deslocamento de avatares. Decorativos não bloqueiam cliques. O paciente zero usa exatamente a aparência normal; o cenário não mostra qual arquivo é a solução.

### 13.2 HUD, janelas e estados

HUD persistente: equipe, tempo restante, pontos, colegas conectados, alertas, quantidades salvas/perdidas, ajuda e som. Botões para mapa, firewall, SIEM e investigação complementam o acesso pelos terminais do mapa.

| Estado | Sinalização |
|---|---|
| Operacional | Tela acesa e rótulo normal |
| Alerta | Contorno âmbar pulsante, ícone e contagem regressiva |
| Isolado por firewall | Escudo + rótulo específico |
| Placa desativada | Cabo desconectado + rótulo específico |
| Criptografado | Tela vermelha, cadeado e rótulo |

Arquivo criado aparece no explorador, mas não cria distintivo “imune”. Alertas permanecem visíveis mesmo com SIEM ou firewall aberto. Não usar janelas que se escondam fora da área útil. Reutilizar um shell de desktop com título, identificadores e fechamento consistente.

Hover e foco abrem cartão compacto; clique abre desktop; toque abre painel com identificadores no cabeçalho. Nada de modais bloqueantes disparados involuntariamente ao mover o mouse.

### 13.3 Interação e responsividade

Firewall sem assistente longo: alvo, ação e botão de ativação na mesma vista. IP e hostname juntos. SIEM privilegia texto, filtros, detalhes e seleção de evidências, sem adornos que denunciem pistas decisivas.

Desktop: mapa com painel lateral. Tablet/celular: alternar mapa e painel em tela cheia, mantendo alertas e HUD compacto. Permitir zoom/arraste do mapa sem reduzir fontes e botões abaixo de tamanho legível. Referência mínima para avaliação: 1366 × 768 no desktop e 390 × 844 no celular.

Navegação completa por teclado, foco visível, retorno de foco ao fechar, `aria-live` para alertas importantes sem anunciar cada segundo e alvos de toque de 44 × 44 pixels. Modo reduzir movimento troca pulsação por contorno fixo. Evitar flashes rápidos, tremores ou efeito CRT que comprometa a leitura.

### 13.4 Sons

| Evento | Efeito |
|---|---|
| Início de alerta | Dois bipes curtos retrô |
| Isolamento confirmado | Confirmação ascendente |
| Ação inválida | Tom curto de erro |
| Criptografia | Tom descendente |
| Diagnóstico correto | Acorde breve de sucesso |
| Vitória por proteção | Vinheta de vitória |
| Derrota/timeout | Vinhetas distintas de encerramento |

Áudio somente após gesto de ativação, com volume e silêncio persistentes por usuário/dispositivo. Feedback textual e visual sempre equivalente. Deduplicar por ID do evento para evitar sons repetidos em reconexão. Não tocar som de “proteção correta” para cada arquivo criado, pois entregaria a solução.

### 13.5 Assets a entregar na implementação

| Grupo | Assets e dimensões-base sugeridas |
|---|---|
| Ambiente | Tiles 32 × 32 de piso, parede, porta e divisória |
| Mobiliário | Mesa 64 × 64, cadeira 32 × 32, armário 32 × 64 |
| Estações | PC 32 × 32 com variantes normal/alerta/perdido; terminais TI 32 × 32 |
| Servidor | Rack ERP 32 × 64 |
| Ícones | Rede, escudo, log, arquivo, relógio, cadeado, volume; 16 × 16 ou 32 × 32 |
| Estados | Sobreposições independentes para isolamento, alerta e seleção |
| Áudio | Arquivos curtos locais, comprimidos, com licença registrada |
| Documentação | Atlas, dimensões, nomes, origem, licença e arquivos editáveis |

O agente visual deve entregar componentes e tokens alinhados a este briefing. O agente do motor continua sendo o responsável pelas regras; animações não decidem prazos nem pontos.

## 14. Modelo de dados persistente

Usar UUIDs ou identificadores opacos equivalentes. Chaves estrangeiras habilitadas no SQLite. Guardar tempos civis em UTC e tempos de jogo em inteiros de milissegundos.

| Tabela | Campos principais e restrições |
|---|---|
| `users` | id, display_name, login_normalized UNIQUE, password_hash, role, active, must_change_password, timestamps |
| `auth_sessions` | id, token_hash UNIQUE, user_id, created_at, expires_at, revoked_at |
| `teams` | id, name, color, active, timestamps |
| `team_memberships` | team_id, user_id, joined_at, left_at; controlar associação vigente |
| `matches` | id, title, status, rules_version, scenario_version, config_json, active_elapsed_ms, clock_anchor_utc, persisted_clock_utc, created_by, timestamps |
| `match_facilitators` | match_id, user_id; chave composta |
| `match_teams` | id/run_id, match_id, team_id, team_name_snapshot, status, score, revision, ended_at_game_ms, end_reason; UNIQUE(match_id, team_id) |
| `match_participants` | match_id, run_id, user_id, display_name_snapshot, ready_at, rules_ack_version; UNIQUE(match_id, user_id) |
| `run_scenarios` | run_id UNIQUE, seed, patient_zero_asset_id, vector, target_order_json, truth_json, template_version; acesso privado |
| `assets` | id, run_id, inventory_code, role, hostname, ip, fictional_user, condition, connectivity, alert_deadline_ms, revision; UNIQUE(run_id, inventory_code), UNIQUE(run_id, ip) |
| `virtual_files` | id, run_id, asset_id, normalized_name, display_name, virtual_directory, created_by, created_at_game_ms, origin; UNIQUE(asset_id, virtual_directory, normalized_name) |
| `firewall_rules` | id, run_id, asset_id, target_ip, action, direction, enabled, created_by, created_at_game_ms; UNIQUE(asset_id) |
| `scheduled_events` | id, run_id, due_game_ms, kind, asset_id, status, payload_json; índice(status, due_game_ms) |
| `simulated_logs` | id, run_id, asset_id, timestamp_utc, available_at_game_ms, source, event_type, structured_json, search_text |
| `investigation_drafts` | run_id UNIQUE, draft_json, revision, updated_by, updated_at_game_ms |
| `investigation_attempts` | id, run_id, actor_id, submitted_json, is_correct, submitted_at_game_ms; conservar tentativas |
| `score_events` | id, run_id, actor_id, asset_id nullable, kind, points, dedup_key UNIQUE, created_at_game_ms |
| `command_receipts` | run_id, actor_id, command_id, payload_hash, result_json; UNIQUE(run_id, command_id) |
| `domain_events` | run_id, sequence, type, public_payload_json, game_time_ms; UNIQUE(run_id, sequence) |
| `audit_events` | id, actor_id, action, target_type, target_id, result, timestamp_utc; sem senhas ou tokens |

Impedir relações cruzadas entre rodadas por chaves compostas `(run_id, asset_id)` nas relações relevantes ou validação transacional equivalente. O mesmo `inventory_code` pode existir em todas as equipes, mas seu `asset_id` não é compartilhado.

`score_events` é a fonte contábil do placar. `match_teams.score` é projeção atualizada na mesma transação. Chaves de deduplicação de exemplo: `run:asset:containment`, `run:diagnosis`, `run:protection-win`.

Índices mínimos: login; sessões por hash/expiração; participantes por usuário/sessão; logs por `(run_id, timestamp_utc)`, `(run_id, asset_id)` e `(run_id, source)`; eventos temporais pendentes por prazo; eventos de domínio por sequência. Busca simples paginada basta no MVP; FTS pode ser acrescentado se medições justificarem.

## 15. Contratos de API e tempo real

### 15.1 Rotas

Todas as rotas abaixo têm prefixo `/api`. Alterações exigem proteção CSRF e autenticação, exceto o fluxo de login com defesa própria. `runId` é validado contra a associação real do usuário, não confiado por vir da URL.

| Método e rota | Uso |
|---|---|
| `POST /auth/login` | Autenticar e emitir cookie de sessão |
| `POST /auth/logout` | Revogar sessão |
| `GET /auth/me` | Identidade, papel e associações autorizadas |
| `POST /auth/change-password` | Trocar senha e revogar outras sessões |
| `GET/POST /admin/users` | Listar/criar contas |
| `PATCH /admin/users/:id` | Alterar/desativar conta |
| `POST /admin/users/:id/reset-password` | Emitir senha temporária |
| `GET/POST /admin/teams` | Listar/criar equipes |
| `PATCH /admin/teams/:id` | Alterar equipe e membros |
| `GET/POST /matches` | Listar sessões permitidas/criar sessão |
| `GET /matches/:id` | Metadados e lobby autorizado |
| `POST /matches/:id/ready` | Confirmar leitura/prontidão |
| `POST /matches/:id/start` | Iniciar, facilitador autorizado |
| `POST /matches/:id/pause` | Pausar todas as equipes |
| `POST /matches/:id/resume` | Retomar todas as equipes |
| `POST /matches/:id/cancel` | Cancelar com motivo auditado |
| `GET /runs/:runId/snapshot` | Estado público atual da própria equipe |
| `GET /runs/:runId/assets/:assetId` | Detalhes autorizados de um ativo |
| `GET /runs/:runId/assets/:assetId/files` | Arquivos visíveis do desktop, se acessível |
| `POST /runs/:runId/commands` | Despachar ação validada e idempotente |
| `GET /runs/:runId/logs` | Logs disponíveis, com filtros e paginação |
| `GET /runs/:runId/investigation` | Rascunho compartilhado e tentativas próprias |
| `GET /matches/:id/leaderboard` | Pontuação/estado, sem segredos |
| `GET /matches/:id/results` | Resultado final e debriefing após encerramento global |
| `GET /admin/matches/:id/monitor` | Acompanhamento privado do facilitador |
| `GET /ws` | Upgrade autenticado; assinatura de canais autorizados |

Separar rotas administrativas e DTOs privados dos endpoints públicos. Códigos comuns: 400 entrada inválida; 401 sem sessão; 403 sem permissão; 404 recurso indisponível; 409 estado alterado/rodada encerrada/ação fora de janela; 429 limite excedido. Erros não incluem stack trace ou gabarito.

### 15.2 Envelope de comando

```json
{
  "commandId": "uuid-do-comando",
  "type": "FIREWALL_BLOCK",
  "assetId": "uuid-do-ativo",
  "expectedAssetRevision": 3,
  "payload": {"targetIp": "10.10.30.13"}
}
```

Comandos permitidos: `FIREWALL_BLOCK`, `DISABLE_NIC`, `CREATE_FILE`, `SAVE_INVESTIGATION_DRAFT`, `SUBMIT_DIAGNOSIS`. O rascunho usa revisão própria e debounce; não salva a cada tecla sem limite. A resposta contém `accepted`, `commandId`, resultado explícito, `pointsAwarded`, revisão do ativo quando aplicável e sequência pública atual. O ator é inferido da sessão autenticada.

Idempotência: hash do payload deve corresponder ao recibo anterior. Reuso de `commandId` com corpo diferente é conflito. Retry de corpo idêntico retorna a resposta original, mesmo depois do encerramento; não executa nova ação.

### 15.3 Eventos públicos

```json
{
  "eventId": "uuid-do-evento",
  "sequence": 42,
  "runId": "uuid-da-rodada",
  "type": "ASSET_ALERT_STARTED",
  "gameTimeMs": 120000,
  "payload": {"assetId": "uuid-do-ativo", "deadlineGameMs": 135000}
}
```

Tipos: `RUN_STARTED`, `ASSET_ALERT_STARTED`, `ASSET_ISOLATED`, `ASSET_ENCRYPTED`, `FILE_CREATED`, `LOGS_AVAILABLE`, `SCORE_CHANGED`, `INVESTIGATION_UPDATED`, `DIAGNOSIS_RESULT`, `RUN_ENDED`, `MATCH_PAUSED`, `MATCH_RESUMED`, `CLOCK_SYNC`, `PRESENCE_CHANGED`.

`LOGS_AVAILABLE` informa que existem novos registros, não transmite o gabarito. `FILE_CREATED` informa operação e ativo; não contém `isWinningFile`. `DIAGNOSIS_RESULT` só aparece à equipe autora. Canais de placar enviam apenas classificação e estado.

WebSocket difunde eventos; comandos de jogo usam HTTP. Isso simplifica autenticação, recibos, retry e auditoria. Inscrições em canais são validadas novamente pelo servidor. Cliente não escolhe um canal arbitrário sem verificação de vínculo.

### 15.4 Reconexão

Ao entrar ou reconectar, cliente obtém snapshot com sequência `S`, relógio e estado autorizado. Assina eventos posteriores a `S`; o servidor faz replay do intervalo retido para fechar a corrida entre snapshot e assinatura. Se o cursor for antigo demais, exigir novo snapshot. Eventos repetidos são ignorados pelo ID/sequência.

Atualizar contagem regressiva localmente entre sincronizações. Exibir “Reconectando” se o canal cair e recuperar snapshot antes de habilitar novas mutações. A rodada continua. Nunca simular confirmação otimista de pontuação ou isolamento antes do commit do servidor.

## 16. Persistência, recuperação e operação

- Ativar WAL, foreign keys e `busy_timeout` apropriado. Guardar SQLite e arquivos auxiliares em volume local persistente, não em filesystem de rede compartilhado [R4].
- Um scheduler por processo examina deadlines persistidos a cada aproximadamente 200 ms. Também avançar deadlines ao processar comandos; polling não concede tempo extra.
- Manter âncora monotônica no processo para avanço do relógio e checkpoint temporal a cada segundo e em toda transação de mutação. Não confiar em relógios dos jogadores.
- Ao reiniciar após falha, carregar a sessão como **pausada para recuperação**, no último tempo de jogo persistido consistente. O período de indisponibilidade não consome os 10 segundos silenciosamente. Facilitador retoma todas as equipes; registrar o incidente operacional.
- Eventos e recibos confirmados antes da falha persistem. Os não confirmados podem ser reenviados com o mesmo ID. O checkpoint não pode retroceder para antes de uma ação já persistida.
- Deploy planejado deve ocorrer fora de partidas ou após pausa global. Proibir duas instâncias do scheduler sobre o mesmo arquivo; falhar na inicialização se já houver instância proprietária.
- Backup por mecanismo consistente do SQLite ou com parada controlada; não copiar somente o arquivo principal enquanto WAL está ativo. Testar restauração com banco, migrations e versão de cenário.
- Health check técnico não expõe estado das equipes. Logs de operação separados das evidências fictícias do SIEM.
- Metas de experiência: ações confirmadas em até 500 ms no percentil 95 em ambiente de teste da capacidade-alvo; transições visíveis em até 1 segundo. Medir e registrar condições do teste. Não prometer esses valores sem medição.

## 17. Segurança do aplicativo

### 17.1 Controles necessários

- Hash de senha com Argon2id e parâmetros alinhados à orientação atual consultada na implementação; nunca cifrar reversivelmente ou logar senhas [R5].
- Sessão opaca no servidor, cookie `HttpOnly`, `Secure` em HTTPS e `SameSite`; rotação após login, expiração definida e revogação no logout/desativação. Não armazenar token de sessão no localStorage [R6].
- HTTPS/WSS em implantação; validação estrita de `Origin` no handshake, sessão válida no upgrade, autorização por canal e encerramento de conexões após revogação. Limitar tamanho e taxa de mensagens; registrar metadados úteis sem tokens ou conteúdo sensível [R7].
- CSRF em ações HTTP, CORS restrito à origem do app e limites de login por conta/origem. Rate limits devem considerar equipes em um mesmo NAT para não bloquear a turma inteira por um colega.
- Controle de acesso em cada recurso e DTO com allowlist de campos. Não usar “esconder botão” como autorização.
- Queries parametrizadas, escape de conteúdo na renderização e CSP compatível com assets locais. Sem HTML arbitrário nos logs, arquivos ou justificativas.
- Limites de tamanho nas entradas, JSON Schema e rejeição de campos não esperados. Impedir path traversal nos nomes virtuais, mesmo sem acesso ao disco.
- Não oferecer upload de executáveis nem endpoints de execução de comandos. Os eventos de ataque são dados sintéticos.
- Credenciais de bootstrap por segredo de implantação, sem senha administrativa fixa no repositório. Imagens, dependências e assets com versões/licenças rastreadas.

As referências OWASP orientam a segurança do aplicativo, não validam automaticamente o produto nem certificam conformidade. São independentes da mecânica fictícia do ataque.

### 17.2 Dados pessoais e retenção

Coletar apenas identificação de jogador, login, associação à equipe e histórico necessário do treinamento. O organizador define prazo de retenção antes de produção e informa finalidade/acesso aos participantes. Não usar dados reais de clientes, incidentes reais ou credenciais corporativas nos cenários. Disponibilizar anonimização de histórico preservando placares quando aplicável. Exportações administrativas, se implementadas depois, precisam manter autorização e neutralizar fórmulas em CSV.

## 18. Critérios de aceite e testes obrigatórios

| ID | Cenário verificável | Resultado esperado |
|---|---|---|
| AC-01 | Cadastrar usuários/equipes e reiniciar o serviço | Cadastros e associações permanecem. |
| AC-02 | Criar sessão com uma equipe | Início bloqueado; com duas elegíveis é permitido. |
| AC-03 | Abrir lobby | Modal de regras automático; sem `RAFUA` ou gabarito. |
| AC-04 | Ler regras antes de iniciar | Cronômetro não corre; após início todos compartilham base temporal. |
| AC-05 | Abrir mapa | Exatamente 10 PCs, 2 terminais TI e 1 ERP com identidade correta. |
| AC-06 | Forçar cenário de teste | Paciente zero possui marcador e não é criptografado; cenário permanece privado. |
| AC-07 | Abrir primeiro alerta | Host pisca/indica alerta por 10 segundos; sem ação, torna-se criptografado. |
| AC-08 | Bloquear por firewall antes do prazo | Host salvo; regra ativa; +10 uma vez. |
| AC-09 | Desativar NIC antes do prazo | Host salvo; +5 uma vez. |
| AC-10 | Tentar isolar host normal, perdido ou da outra equipe | Ação rejeitada; zero pontos; estado íntegro. |
| AC-11 | Duas ações concorrentes no mesmo alvo | Apenas uma contenção e um prêmio; ambos clientes convergem. |
| AC-12 | Retry do mesmo `commandId` | Mesmo recibo, sem efeitos repetidos. |
| AC-13 | Comando exatamente no deadline | Criptografia tem precedência; comando não salva. |
| AC-14 | Criar `rafua.txt` e depois `RaFuA` | Primeiro é arquivo comum; segundo satisfaz marcador sem extensão. |
| AC-15 | Criar marcador no último milissegundo anterior ao deadline | Cancela criptografia; não concede pontos de contenção. |
| AC-16 | Acessar host isolado | Console local e criação de arquivo disponíveis. |
| AC-17 | Acessar host criptografado | Apenas resgate, sem ações internas. |
| AC-18 | Proteger todos os sobreviventes, incluindo ERP | +500, vitória local, eventos cancelados e placar congelado. |
| AC-19 | Proteger PCs, deixando ERP sem arquivo | Vitória ainda não ocorre; ERP também é necessário. |
| AC-20 | Perder os nove PCs não pacientes zero | ERP entra no alerta final; paciente zero não bloqueia essa condição. |
| AC-21 | Salvar ao menos um dos nove PCs por isolamento | ERP não entra em ataque final por esse gatilho. |
| AC-22 | Deixar ERP atingir deadline sem contenção | Derrota local; nenhuma ação posterior altera pontos. |
| AC-23 | Diagnóstico correto sem arquivo | +500; rodada continua. |
| AC-24 | Diagnóstico incorreto | Sem pontos, sem dica por campo, cooldown e limite por equipe. |
| AC-25 | Obter ambos os bônus antes do encerramento | Soma +1.000 além dos isolamentos. |
| AC-26 | Atingir 20 minutos sem resultado terminal | Timeout, pontos persistidos, ranking atualizado. |
| AC-27 | Uma equipe vencer cedo | As outras continuam; gabarito não é liberado antes do fim global. |
| AC-28 | Reconectar após perder eventos | Snapshot/replay converge sem dobrar som, pontos ou ação. |
| AC-29 | Reiniciar backend durante alerta | Recuperação pausada no estado persistido, sem perda pelo downtime. |
| AC-30 | Pausar/retomar | Relógio geral e deadlines preservam tempo restante para todas as equipes. |
| AC-31 | Exercitar os três vetores com cada um dos dez PCs | Pistas, usuários, IPs e gabarito consistentes nos 30 arranjos. |
| AC-32 | Inspecionar APIs/bundle/socket do jogador | Nenhum campo privado, fila futura ou dado de outra equipe. |
| AC-33 | Tentar arquivo com caminho e justificativa HTML | Rejeição ou exibição como texto; sem escrita real ou script. |
| AC-34 | Navegar só por teclado e com redução de movimento | Mesmas ações e informações, sem depender de piscar ou som. |
| AC-35 | Comparar placar com livro de pontos após restart | Soma exata e mesma classificação, inclusive empates. |

### 18.1 Estratégia de verificação

1. **Unidade:** relógio falso, transições, deadlines, marcador, pontuação, fim e rank. Não usar esperas reais de 20 minutos.
2. **Integração:** transações SQLite, idempotência, auth, autorização entre equipes, scheduler e restauração.
3. **E2E:** pelo menos dois contextos de navegador na mesma equipe e um em equipe diferente; contenção simultânea, diagnóstico, vitória, perda do ERP e reconexão.
4. **Cenários:** verificar os 30 arranjos paciente zero × vetor e propriedades invariantes em seeds adicionais, sem adivinhar respostas via frontend.
5. **Carga:** capacidade-alvo de 60 conexões; medir latência de ação/propagação, escrita e jitter de deadline com relatório.
6. **Visual/usabilidade:** renderizar as telas-chave e ensaiar o fluxo do firewall em 10 segundos. Se navegação inviabilizar a tarefa, corrigir a UI sem mudar silenciosamente o prazo.

## 19. Plano para os agentes de implementação

### 19.1 Estrutura de repositório sugerida

| Caminho | Responsabilidade |
|---|---|
| `apps/web/src/features/` | Mapa, desktops, SIEM, firewall, administração e resultados |
| `apps/web/src/design/` | Tokens, componentes, sprites e som |
| `apps/api/src/modules/` | Rotas, autenticação, autorização e serviços |
| `apps/api/src/engine/` | Motor determinístico, transições e agendamento |
| `apps/api/src/scenarios/` | Templates privados, geração e gabaritos |
| `packages/contracts/` | Tipos e schemas públicos; nenhum segredo de cenário |
| `db/migrations/` | Migrations versionadas |
| `tests/unit/`, `tests/integration/`, `tests/e2e/` | Verificação das regras críticas |
| `docs/` | Arquitetura, operação, regras e decisões |

### 19.2 Divisão de trabalho

| Agente | Entrega e fronteira |
|---|---|
| Líder técnico | Contratos, migrations, integração, revisão de decisões e gates de aceite. |
| Design separado | Planta, pixel art, tokens, componentes acessíveis, responsividade, sons e inventário de assets. Não altera motor ou pontos. |
| Backend/motor | Contas, equipes, sessões, relógio, transações, ações, ranking e recuperação. |
| Cenários/SIEM | Três cadeias investigativas, ruído equilibrado, filtros, evidências e testes de consistência. |
| Frontend | Implementação visual com contratos públicos e sincronização autoritativa. |
| QA/segurança | Testes de deadline/concorrência, isolamento de equipes, vazamento de gabarito e fluxos completos. |

A divisão descreve responsabilidades; os agentes podem trabalhar por etapas, sem exigir seis execuções simultâneas. O agente de design precisa ser uma atuação separada da implementação do motor, conforme pedido.

### 19.3 Ordem de implementação

1. Registrar decisões desta especificação e criar contratos públicos/privados separados.
2. Implementar motor puro e testes dos limites de 10 segundos, proteção, ERP e pontos.
3. Criar persistência, auth, usuários, equipes e lobby.
4. Implementar uma fatia completa com duas equipes: iniciar → alertar → conter → persistir → refletir nos navegadores.
5. Adicionar arquivos virtuais e condição de proteção; depois ERP, timeout e ranking.
6. Implementar os três cenários, SIEM e diagnóstico.
7. Integrar assets, modal inicial, sons, acessibilidade e telas administrativas.
8. Executar testes de recuperação, autorização, competição, carga e revisão visual.
9. Empacotar implantação, migrations, bootstrap seguro, backup/restore e manual do facilitador.

**Não aceitar como MVP:** tela demonstrativa sem backend, placar somente em localStorage, cronômetro decisório no browser, respostas fixas no frontend, equipes que compartilham máquinas ou logs reais usados como cenário.

### 19.4 Prompt de partida para o agente líder

> Implemente a aplicação ACME Ransomware Arena conforme esta especificação. Antes de codificar, extraia os invariantes do motor e converta os critérios AC-01 a AC-35 em um plano de validação. Preserve as regras confirmadas e registre explicitamente qualquer desvio necessário. Use TypeScript, React/Vite, Fastify, SQLite e WebSocket em um monólito modular. Mantenha motor, cenários e gabarito no backend. Solicite a um agente de design separado os assets e componentes descritos na seção 13. Construa primeiro uma fatia multiusuário funcional, com persistência, prazo autoritativo e pontuação idempotente. Não implemente ransomware real, execução remota, controle real de rede ou uma simples maquete sem funcionamento. Ao terminar, entregue código, testes executados, screenshots das telas principais, instruções de execução e limitações verificadas.

## 20. Debriefing e fronteiras do MVP

Após encerramento global, cada equipe consulta linha do tempo: vetor sorteado, usuário fictício, paciente zero, pistas que sustentam o diagnóstico, arquivos criados, contenções, máquinas perdidas, ERP e composição dos pontos. Apresentar o mecanismo do arquivo e esclarecer que se trata de fraqueza artificial do exercício.

Facilitador discute divisão de tarefas, velocidade da contenção e qualidade das evidências. O histórico permite repetir o treinamento com novo sorteio, sem alterar a rodada anterior.

Fora do MVP: malware/exploits reais, integração com ambiente corporativo, restauração de backup como mecânica, reconexão de máquinas, movimentação de avatares, voz/chat interno, LLM, importação de logs reais, pagamentos e agentes instalados nos notebooks. Essas ausências delimitam o produto e mantêm a implementação leve.

## 21. Referências técnicas verificadas

Consultadas em 28/09/2026. As regras de pontuação, o marcador e o calendário são decisões deste produto, não recomendações das fontes abaixo.

- **[R1] Fastify — TypeScript:** https://fastify.dev/docs/latest/Reference/TypeScript/
- **[R2] Fastify — plugin oficial WebSocket:** https://github.com/fastify/fastify-websocket
- **[R3] Vite — Getting Started:** https://vite.dev/guide/
- **[R4] SQLite — Write-Ahead Logging:** https://www.sqlite.org/wal.html
- **[R5] OWASP — Password Storage Cheat Sheet:** https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html
- **[R6] OWASP — Session Management Cheat Sheet:** https://cheatsheetseries.owasp.org/cheatsheets/Session_Management_Cheat_Sheet.html
- **[R7] OWASP — WebSocket Security Cheat Sheet:** https://cheatsheetseries.owasp.org/cheatsheets/WebSocket_Security_Cheat_Sheet.html

