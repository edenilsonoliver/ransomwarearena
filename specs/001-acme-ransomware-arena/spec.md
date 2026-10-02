# Feature Specification: ACME Ransomware Arena

**Feature Branch**: `001-acme-ransomware-arena`

**Created**: 2026-09-28

**Status**: Draft

**Input**: User description: "ACME Ransomware Arena — aplicação web multiusuário de treinamento (tabletop/cyber range) em resposta a incidentes de ransomware, especificada integralmente em ACME_Ransomware_Arena_Especificacao.md. Ver documento fonte para o detalhamento completo de regras confirmadas (RG-01 a RG-16), decisões de produto, modelo de dados, contratos de API e critérios de aceite (AC-01 a AC-35)."

> **Nota de confidencialidade**: Este documento é de uso interno da equipe de desenvolvimento e do facilitador, equivalente em sigilo ao documento fonte `ACME_Ransomware_Arena_Especificacao.md`. Ele descreve o mecanismo de solução do exercício (arquivo `RAFUA`, paciente zero, vetores de ataque) e não deve ser publicado no bundle do frontend nem exposto aos jogadores.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Rodada jogável completa: conter, vencer ou perder (Priority: P1)

Um facilitador cria uma sessão com duas ou mais equipes. Cada equipe recebe uma instância isolada do mesmo escritório fictício da ACME (10 PCs de usuários, 2 terminais de TI, 1 servidor ERP). Ao longo de até 20 minutos, computadores entram em alerta de criptografia iminente; os jogadores devem contê-los dentro de 10 segundos usando o firewall simulado ou desativando a placa de rede do host. A equipe vence a rodada ao proteger todos os ativos de negócio sobreviventes (os 10 PCs e o ERP) contra a criptografia; perde imediatamente se o ERP for criptografado; ou a rodada expira em timeout aos 20 minutos preservando a pontuação acumulada.

**Why this priority**: É o núcleo jogável mínimo do produto. Sem contenção, condições terminais e pontuação funcionando de forma multiusuário e persistente, não existe exercício de treinamento — apenas uma demonstração estática. Todas as demais funcionalidades (investigação, administração, resultados) dependem desta fatia estar completa e corretamente sincronizada entre os clientes de uma mesma equipe.

**Independent Test**: Pode ser testado de ponta a ponta com duas equipes de dois jogadores cada: iniciar uma sessão, deixar um alerta expirar sem ação (host perdido), conter outro alerta pelo firewall e outro pela placa de rede, proteger os ativos restantes com o arquivo de proteção e confirmar que a equipe recebe a vitória, os pontos corretos e que a outra equipe continua jogando de forma independente.

**Acceptance Scenarios**:

1. **Given** uma sessão em lobby com duas equipes elegíveis (pelo menos um jogador pronto em cada), **When** o facilitador inicia a partida, **Then** o cronômetro começa para todas as equipes ao mesmo tempo e cada equipe recebe seu próprio cenário privado (paciente zero e vetor sorteados) sem visibilidade cruzada entre equipes.
2. **Given** um computador de negócio em estado de alerta com prazo de 10 segundos, **When** um jogador confirma uma regra de bloqueio de firewall para o host antes do prazo, **Then** o host é isolado, a equipe recebe 10 pontos uma única vez para aquele ativo, e o alerta é cancelado para todos os membros da equipe em tempo real.
3. **Given** o mesmo cenário de alerta, **When** um jogador desativa a placa de rede do host antes do prazo, **Then** o host é isolado, a equipe recebe 5 pontos uma única vez para aquele ativo (alternativa não cumulativa ao firewall).
4. **Given** um computador de negócio em alerta, **When** nenhuma ação de contenção nem criação do arquivo de proteção ocorre antes do prazo de 10 segundos, **Then** o host passa a estado criptografado, perdido para o restante da rodada, exibindo apenas uma tela de resgate fictícia.
5. **Given** que os nove PCs de negócio diferentes do paciente zero da equipe estão todos criptografados, **When** o motor reavalia condições terminais, **Then** o ERP entra em alerta final com prazo de 10 segundos (o paciente zero nunca é contabilizado nessa condição).
6. **Given** que o ERP é criptografado por falta de contenção, **When** o motor processa o evento, **Then** a rodada da equipe termina imediatamente em derrota, os pontos acumulados são preservados e nenhuma ação futura altera a pontuação.
7. **Given** que todos os ativos de negócio ainda não criptografados (PCs sobreviventes e ERP) possuem o arquivo de proteção válido, **When** o motor reavalia a condição de vitória, **Then** a equipe recebe 500 pontos uma única vez, a rodada é marcada como vencida por proteção, eventos futuros são cancelados e a interface informa quantos ativos foram perdidos antes da vitória.
8. **Given** que a rodada atinge 1.200 segundos de jogo ativo sem vitória ou derrota, **When** o motor processa o avanço de tempo, **Then** a rodada termina em timeout preservando a pontuação obtida até então, sem convertê-la em vitória ou derrota.
9. **Given** duas equipes jogando simultaneamente, **When** uma equipe termina sua rodada (vitória, derrota ou timeout), **Then** a outra equipe continua jogando normalmente até seu próprio resultado terminal, sem qualquer equipe ter acesso ao gabarito ou ao estado da outra.

---

### User Story 2 - Investigação no SIEM e diagnóstico do incidente (Priority: P2)

Os jogadores usam um console de SIEM investigativo para filtrar e correlacionar centenas de eventos sintéticos (e-mail, endpoint, rede, dispositivo removível, navegador, firewall) gerados para a rodada de sua equipe, com o objetivo de identificar qual computador foi o "paciente zero" do ataque e qual foi o vetor de entrada (phishing, pendrive contaminado ou software pirata). A equipe registra evidências selecionadas e envia um formulário de diagnóstico; um diagnóstico correto concede uma pontuação bônus significativa, independente de a equipe já ter vencido por proteção.

**Why this priority**: Complementa o objetivo pedagógico central de investigação e correlação de eventos, mas o exercício continua sendo jogável e avaliável mesmo que uma equipe nunca envie um diagnóstico (a vitória por proteção não depende disso). Por isso vem depois do núcleo de contenção/pontuação, mas antes de funcionalidades administrativas e de resultado, pois faz parte da experiência central de treinamento.

**Independent Test**: Pode ser testado isoladamente abrindo o SIEM de uma rodada em andamento, aplicando filtros por host/usuário/fonte/intervalo de tempo, selecionando ao menos duas evidências de fontes diferentes, preenchendo o formulário de diagnóstico com paciente zero e vetor corretos, e confirmando o recebimento da pontuação bônus e o bloqueio de novas tentativas premiadas.

**Acceptance Scenarios**:

1. **Given** uma rodada em andamento, **When** um jogador abre o console do SIEM, **Then** ele vê uma tabela paginada (50 linhas) de eventos com horário, fonte, host, usuário, tipo de evento e resumo, filtrável por intervalo, host, usuário, IP, fonte, categoria e texto livre.
2. **Given** os eventos disponíveis desde o início da rodada, **When** o jogador aplica os filtros relevantes, **Then** as pistas essenciais para provar a cadeia causal do ataque (ação inicial do usuário do paciente zero, execução do artefato, distribuição, consulta ao arquivo de proteção, ausência de alteração de documentos no paciente zero) estão presentes e localizáveis, independente das ações de contenção já realizadas.
3. **Given** evidências relevantes de pelo menos duas fontes diferentes, **When** um jogador as seleciona e envia o formulário de diagnóstico com o paciente zero e o vetor corretos, **Then** a equipe recebe 500 pontos uma única vez e a interface confirma "Diagnóstico confirmado".
4. **Given** um diagnóstico com paciente zero ou vetor incorretos, **When** o jogador o envia, **Then** a equipe recebe uma mensagem genérica de reprovação sem indicar qual campo está errado, nenhum ponto é concedido, e um cooldown de 60 segundos é aplicado antes de nova tentativa, com no máximo 3 tentativas por equipe na rodada.
5. **Given** uma equipe que já venceu por proteção, **When** ela envia um diagnóstico correto antes do encerramento local da rodada, **Then** ela ainda recebe a pontuação bônus de diagnóstico somada à de proteção (até 1.000 pontos combinados), pois o envio do diagnóstico não é pré-requisito nem é anulado pela vitória por proteção.

---

### User Story 3 - Cadastro e administração controlados de contas e sessões (Priority: P3)

Um administrador cadastra contas de usuários (nome de exibição, login, senha) e equipes, define papéis (Administrador, Facilitador, Jogador) e aloca usuários em equipes. Um facilitador cria sessões competitivas vinculando duas ou mais equipes, acompanha o lobby de prontidão, inicia a partida de forma atômica para todas as equipes, pode pausar e retomar globalmente, e encerra ou cancela sessões quando necessário.

**Why this priority**: É pré-requisito operacional para que qualquer sessão de treinamento aconteça de forma organizada e rastreável, mas não faz parte da experiência de jogo em si — pode ser testada e demonstrada de forma independente das mecânicas de jogo (User Stories 1 e 2), usando dados de teste já cadastrados enquanto essa camada administrativa está em construção.

**Independent Test**: Pode ser testado isoladamente: um administrador cria usuários e equipes, aloca membros, e um facilitador cria uma sessão vinculando essas equipes; o sistema deve impedir o início com menos de duas equipes elegíveis e permitir o início assim que a condição mínima for satisfeita, sem depender de as mecânicas de contenção/investigação estarem implementadas.

**Acceptance Scenarios**:

1. **Given** nenhuma sessão pública de autocadastro disponível, **When** um administrador cria uma conta de usuário com nome de exibição, login único e senha, **Then** a conta é criada com papel definido, estado ativo, e o login é tratado sem diferenciação de maiúsculas/minúsculas ou espaços nas extremidades.
2. **Given** usuários e equipes cadastrados, **When** o administrador aloca um usuário a uma equipe, **Then** o usuário passa a poder representar exatamente uma equipe por sessão (e não pode estar em outra equipe ativa ao mesmo tempo); associações anteriores em outras sessões permanecem congeladas no histórico.
3. **Given** uma sessão em rascunho com apenas uma equipe vinculada, **When** o facilitador tenta iniciar a partida, **Then** o início é bloqueado até que pelo menos duas equipes distintas, cada uma com um jogador habilitado, estejam vinculadas.
4. **Given** uma sessão em lobby com participantes aguardando, **When** todos os jogadores cadastrados confirmam prontidão ou o facilitador força o início com ausentes de forma explícita, **Then** a sessão inicia de forma atômica, fixando a composição de participantes e gerando os cenários privados de cada equipe.
5. **Given** uma sessão em execução, **When** o facilitador aciona pausa, **Then** o cronômetro e todos os prazos pendentes são congelados igualmente para todas as equipes até a retomada, e a ação é registrada em trilha de auditoria.
6. **Given** um usuário ou equipe com resultados históricos associados, **When** o administrador tenta excluí-los fisicamente, **Then** o sistema impede a exclusão que romperia resultados, oferecendo desativação (e, quando aplicável, anonimização) como alternativa.

---

### User Story 4 - Resultados, ranking e debriefing (Priority: P4)

Após o encerramento de uma sessão (todas as equipes terminando ou o tempo comum expirando), os participantes acessam uma classificação da sessão ordenada por pontuação, com critérios de desempate definidos, e um debriefing por equipe mostrando a linha do tempo do que aconteceu (vetor, paciente zero, pistas, contenções, máquinas perdidas, composição da pontuação). Durante a sessão, um placar (leaderboard) mostra pontuação e estado geral sem revelar gabarito ou dados de outras equipes.

**Why this priority**: Fecha o ciclo pedagógico do exercício (o debriefing é essencial ao aprendizado), mas depende inteiramente dos dados gerados pelas User Stories 1–3 já existirem; é a camada de "fechamento" e pode ser desenvolvida/testada com dados de rodadas já concluídas por scripts de teste.

**Independent Test**: Pode ser testado com um conjunto de rodadas já finalizadas (via dados de teste): abrir o leaderboard durante uma sessão parcialmente concluída e confirmar que nenhum gabarito vaza; finalizar todas as equipes e confirmar que a classificação final e o debriefing completo ficam disponíveis com os critérios de desempate corretos.

**Acceptance Scenarios**:

1. **Given** uma sessão com equipes ainda jogando e uma equipe já finalizada, **When** qualquer participante consulta o leaderboard, **Then** ele vê nome da equipe, pontuação e estado geral de todas as equipes, sem visão de logs, gabarito ou detalhes de outras equipes, e o gabarito da equipe que terminou não é revelado antes do fim global.
2. **Given** duas ou mais equipes empatadas em pontuação ao final da sessão, **When** o sistema calcula a classificação final, **Then** o desempate considera primeiro a menor quantidade de ativos de negócio criptografados e depois o menor tempo de conclusão, aplicado apenas entre as equipes empatadas que venceram por proteção; persistindo o empate, as equipes compartilham a posição.
3. **Given** todas as equipes de uma sessão finalizadas, **When** um participante acessa o debriefing de sua equipe, **Then** ele vê o vetor sorteado, o usuário fictício e host do paciente zero, as evidências que sustentam o diagnóstico, arquivos de proteção criados, contenções realizadas, máquinas perdidas, o desfecho do ERP e a composição total da pontuação.
4. **Given** o histórico de sessões anteriores, **When** um administrador ou facilitador consulta o histórico de uma equipe, **Then** ele vê as melhores pontuações por sessão, com a versão do cenário e os parâmetros de dificuldade utilizados, sem somar rodadas distintas como se fossem diretamente comparáveis.

---

### User Story 5 - Modal de regras, acessibilidade e experiência retrô (Priority: P5)

Ao entrar pela primeira vez no lobby de uma sessão, cada jogador vê um modal obrigatório com visual de tela de resgate fictícia, explicando as regras do exercício sem revelar a solução, com controles de som/volume e redução de animações. Toda a experiência (mapa do escritório, consoles, formulários) deve ser navegável por teclado, responsiva em desktop/tablet/celular e com feedback sonoro/visual redundante para os eventos principais do jogo.

**Why this priority**: É importante para a qualidade da experiência e para a acessibilidade do treinamento, mas é a camada mais desacoplada das regras de negócio centrais — o jogo é funcionalmente completo e testável sem ela (com uma UI mínima), e pode ser refinada iterativamente por cima das demais User Stories já funcionando.

**Independent Test**: Pode ser testado isoladamente abrindo o lobby de uma sessão de teste, verificando que o modal aparece automaticamente, que o cronômetro não avança enquanto o modal não é confirmado, que a navegação completa (abrir consoles, preencher formulários, fechar modais) funciona apenas com teclado, e que a redução de movimento substitui animações pulsantes por contornos fixos.

**Acceptance Scenarios**:

1. **Given** um jogador entrando pela primeira vez no lobby de uma sessão, **When** a página carrega, **Then** o modal obrigatório de regras abre automaticamente, com foco inicial no título, sem revelar o nome do arquivo de proteção, a identidade do paciente zero ou o vetor sorteado.
2. **Given** o modal de regras aberto, **When** o jogador confirma a leitura ("Li as regras e estou pronto") antes do início da partida, **Then** essa confirmação é registrada como prontidão, mas o cronômetro da partida só começa quando o facilitador iniciar oficialmente.
3. **Given** uma partida já em andamento, **When** um jogador entra atrasado, **Then** ele vê o modal de regras com aviso de que o tempo já está correndo, sem que sua entrada pause o cronômetro para a equipe.
4. **Given** qualquer tela do jogo, **When** um usuário navega exclusivamente por teclado, **Then** todas as ações (inspecionar ativo, abrir desktop, criar arquivo, acessar firewall/SIEM, enviar diagnóstico, reabrir ajuda) são executáveis sem mouse, com foco visível e retorno de foco ao fechar modais.
5. **Given** a opção "Reduzir animações" ativada, **When** um ativo entra em alerta, **Then** a sinalização usa contorno fixo em vez de pulsação, mantendo o mesmo significado e o mesmo tempo de reação disponível.

---

### Edge Cases

- Dois jogadores da mesma equipe tentam conter o mesmo ativo em alerta ao mesmo tempo: apenas o primeiro comando confirmado pelo servidor vale; o segundo jogador recebe o estado atualizado e não gera pontuação adicional nem erro visível de "ativo já sofreu contenção" com detalhes de raça.
- Um comando de contenção chega ao servidor exatamente no instante do prazo de 10 segundos: a criptografia tem precedência sobre o comando, que não deve ser aceito como salvamento tardio.
- O mesmo `commandId` é reenviado pelo cliente (ex.: por perda de conexão e retry automático) com o payload idêntico: o servidor retorna o mesmo recibo anterior sem executar a ação novamente, mesmo após o encerramento da rodada.
- Um cliente perde a conexão de tempo real durante a partida e reconecta: ao reconectar, ele deve obter um snapshot atualizado do estado e assinar eventos subsequentes sem duplicar sons, pontos ou ações já aplicadas.
- O backend reinicia (falha ou deploy) enquanto um ativo está em alerta: ao voltar, a sessão retorna pausada para recuperação no último tempo de jogo persistido consistente, sem que o período de indisponibilidade seja contado como parte da janela de 10 segundos.
- O facilitador pausa e depois retoma a sessão: o tempo restante de todos os prazos pendentes (alertas de ativos, alerta final do ERP) deve ser preservado igualmente para todas as equipes, sem perda nem ganho de tempo pela pausa.
- Uma equipe termina sua rodada (vitória, derrota ou timeout) muito antes das demais: seus jogadores não devem obter acesso ao gabarito da própria rodada nem à de outras equipes até o encerramento global da sessão.
- Um jogador tenta isolar (firewall ou placa de rede) um host que está normal (fora de alerta), já criptografado, ou pertencente a outra equipe: a ação é rejeitada sem conceder ou subtrair pontos, preservando o estado do ativo.
- Um jogador tenta criar o arquivo de proteção com variações de maiúsculas/minúsculas, extensão, espaços ou caminho diferente do esperado: apenas o nome exato (ignorando maiúsculas/minúsculas, sem extensão, sem espaços nas extremidades) satisfaz a condição de proteção; variações criam apenas um arquivo comum sem efeito de proteção.
- A equipe perde os nove PCs de negócio diferentes do paciente zero antes de conseguir proteger algum deles: o ERP entra automaticamente em sua janela final de alerta; se ao menos um desses nove PCs foi isolado ou protegido a tempo, essa condição de alerta final do ERP não é disparada por essa via.

## Requirements *(mandatory)*

### Functional Requirements

**Identidade, cadastro e papéis**

- **FR-001**: O sistema MUST permitir que um administrador cadastre contas de usuário com nome de exibição, login único (normalizado sem diferenciação de maiúsculas/minúsculas e sem espaços nas extremidades), senha e papel (Administrador, Facilitador ou Jogador).
- **FR-002**: O sistema MUST impedir autocadastro público de contas; toda conta é criada por um administrador.
- **FR-003**: O sistema MUST permitir que um administrador desative contas e equipes, e MUST impedir a exclusão física de usuários ou equipes que romperia resultados históricos já registrados.
- **FR-004**: O sistema MUST permitir que um administrador emita uma senha temporária para um usuário, exigindo troca obrigatória no próximo acesso.
- **FR-005**: O sistema MUST restringir as permissões de cada papel: Administrador gerencia contas, equipes e sessões e configura retenção; Facilitador gerencia apenas as sessões atribuídas a ele (iniciar, pausar, encerrar, conduzir debriefing, ver gabarito em área privada); Jogador acessa exclusivamente sua própria equipe e rodada.

**Equipes e sessões**

- **FR-006**: O sistema MUST permitir cadastrar equipes com nome único, cor/ícone e membros, e MUST permitir que um usuário integre equipes diferentes ao longo do tempo, mas represente exatamente uma equipe por sessão. O sistema MUST NOT permitir que um mesmo usuário integre duas ou mais equipes ativas ao mesmo tempo: a tentativa é recusada com erro explícito (`USER_ALREADY_IN_TEAM`) indicando a equipe atual, e a associação anterior só se encerra quando o administrador o remove dela (o histórico é preservado).
- **FR-007**: O sistema MUST congelar a composição de participantes de uma sessão no momento do início, preservando esse registro histórico mesmo que cadastros sejam alterados posteriormente.
- **FR-008**: O sistema MUST permitir que um facilitador crie uma sessão competitiva vinculando duas ou mais equipes distintas, e MUST bloquear o início da sessão enquanto essa condição mínima (duas equipes, cada uma com ao menos um jogador habilitado) não for satisfeita.
- **FR-009**: O sistema MUST seguir o ciclo de vida de sessão `DRAFT → LOBBY → RUNNING ↔ PAUSED → FINISHED`, com `CANCELLED` como estado terminal administrativo distinto de derrota e excluído do ranking competitivo.
- **FR-010**: O sistema MUST exigir que os participantes confirmem prontidão ("Li as regras e estou pronto") no lobby antes do início, MUST permitir que o facilitador inicie a sessão mesmo com ausentes mediante confirmação explícita na interface administrativa, e MUST iniciar a sessão de forma única e atômica para todas as equipes (composição fixada, cenários privados gerados, relógio definido, snapshot inicial enviado).
- **FR-011**: O sistema MUST manter o cronômetro parado durante a leitura inicial das regras, iniciando somente quando o facilitador confirmar o início da partida.
- **FR-012**: O sistema MUST permitir que um jogador entre atrasado em uma sessão já iniciada sem pausar o cronômetro da equipe, e MUST exibir a ele o modal de regras com aviso de que o tempo já está em andamento.
- **FR-013**: O sistema MUST manter a rodada em andamento mesmo quando um jogador sai, atualiza a página ou perde conexão, e MUST permitir que apenas o facilitador pause/retome a sessão, afetando igualmente todas as equipes e registrando a ação em auditoria.
- **FR-014**: O sistema MUST tratar rodadas de equipes diferentes como independentes: uma equipe concluir sua rodada não deve encerrar ou afetar as demais equipes da mesma sessão.
- **FR-015**: O sistema MUST publicar os resultados definitivos de uma sessão somente após todas as equipes atingirem um resultado terminal (vitória, derrota ou timeout) ou o tempo comum expirar, sem revelar gabaritos de equipes que terminaram antes das demais.

**Inventário e estado dos ativos**

- **FR-016**: O sistema MUST modelar 13 ativos visíveis por rodada: 10 computadores de usuários de negócio (3 do Financeiro, 2 da Contabilidade, 4 do RH, 1 da Secretaria), 2 terminais de TI (console do firewall e console do SIEM) e 1 servidor ERP, cada um com hostname, IP simulado e usuário fictício associado, distintos e clicáveis no mapa.
- **FR-017**: O sistema MUST fornecer a cada equipe uma instância isolada da mesma topologia de ativos, com estado próprio por rodada, sem qualquer vazamento de estado entre equipes ou entre rodadas.
- **FR-018**: O sistema MUST exibir hostname, IP simulado, usuário fictício e situação visível de um ativo ao ser inspecionado (hover/foco em desktop, botão "Informações" em toque).
- **FR-019**: O sistema MUST sortear, no início de cada rodada, um dos dez PCs de usuários como "paciente zero" (nunca um terminal de TI ou o ERP), atribuindo a ele desde o início um marcador de proteção válido e evidências de execução do componente distribuidor, sem jamais submetê-lo à criptografia.
- **FR-020**: O sistema MUST sortear, por equipe, um vetor de entrada entre phishing, pendrive contaminado ou software pirata, de forma independente entre equipes (repetições entre equipes são legítimas).
- **FR-021**: O sistema MUST iniciar todos os ativos de uma rodada em estado normal, conectados e sem arquivos de proteção (exceto o paciente zero, que já possui o marcador), mas MUST disponibilizar desde o início um histórico de eventos investigativos anterior ao início da rodada.

**Ciclo de alerta, contenção e criptografia**

- **FR-022**: O sistema MUST emitir, para cada PC de negócio diferente do paciente zero, exatamente uma janela de alerta de criptografia ao longo da rodada, seguindo uma ordem embaralhada e persistida por rodada (seed privada), com o primeiro alerta ocorrendo por volta de 45 segundos após o início e alertas subsequentes espaçados por aproximadamente 75 segundos. Os alertas MUST poder chegar em **ondas** de 1 a 3 ativos que começam a ser criptografados quase simultaneamente (milissegundos de diferença entre eles, cada um com o seu próprio prazo), com o tamanho de cada onda sorteado de forma aleatória e determinística pela seed privada de cada equipe; uma onda de N ativos ocupa N intervalos da agenda, de modo que o ritmo médio e a duração do plano não mudam.
- **FR-023**: O sistema MUST conceder exatamente 10 segundos de prazo a partir do início de cada alerta para que a equipe contenha ou proteja o ativo antes da criptografia se concretizar.
- **FR-024**: O sistema MUST permitir, apenas durante a janela de alerta ativa de um ativo, duas formas de contenção mutuamente exclusivas quanto à pontuação: bloqueio via firewall simulado (10 pontos) ou desativação da placa de rede do host (5 pontos), premiando cada ativo uma única vez.
- **FR-025**: O sistema MUST permitir a criação do arquivo de proteção em qualquer ativo de negócio ainda não criptografado a qualquer momento (dentro ou fora de uma janela de alerta), cancelando uma criptografia pendente sem conceder pontuação de contenção quando aplicado durante um alerta ativo.
- **FR-026**: O sistema MUST transformar um ativo em "criptografado" (perdido pelo restante da rodada) quando seu prazo de alerta expirar sem contenção nem proteção válida aplicada a tempo, rejeitando qualquer comando de alteração subsequente sobre esse ativo.
- **FR-027**: O sistema MUST manter ativos isolados (por firewall ou por placa de rede desativada) acessíveis como consoles locais simulados, permitindo a criação do arquivo de proteção neles sem exigir reconexão à rede.
- **FR-028**: O sistema MUST tratar cada ativo como elegível a no máximo uma tentativa de ataque e uma contenção premiada por rodada; não há reconexão, remoção de proteção, remoção de regra de firewall nem recuperação de máquina já criptografada no escopo desta especificação.

**Condições terminais e ERP**

- **FR-029**: O sistema MUST disparar a janela de alerta final do servidor ERP quando todos os nove PCs de negócio diferentes do paciente zero estiverem no estado criptografado (o paciente zero nunca conta para essa condição); PCs isolados ou protegidos contam como salvos e não disparam essa condição sozinhos.
- **FR-030**: O sistema MUST conceder à equipe a vitória por proteção quando todos os ativos de negócio ainda não criptografados (os PCs sobreviventes e o ERP, mas não os terminais de TI) possuírem o arquivo de proteção válido e ao menos uma criação válida tiver sido feita pela própria equipe durante a rodada; ativos em alerta contam como ainda não criptografados e ativos isolados contam como saudáveis para esse cálculo.
- **FR-031**: O sistema MUST encerrar a rodada da equipe em derrota imediata quando o servidor ERP for criptografado, independentemente de outras condições.
- **FR-032**: O sistema MUST encerrar a rodada da equipe em timeout ao atingir 1.200 segundos de jogo ativo sem resultado terminal anterior, preservando a pontuação acumulada até esse momento e sem convertê-la em vitória ou derrota.
- **FR-033**: O sistema MUST, ao atingir qualquer condição terminal (vitória, derrota ou timeout), cancelar eventos futuros pendentes daquela rodada e congelar a pontuação e o estado da equipe a partir desse instante.

**Firewall simulado**

- **FR-034**: O sistema MUST fornecer um console de firewall simulado, acessível a todos os membros da equipe simultaneamente, permitindo criar e ativar uma regra de bloqueio (nome sugerido automaticamente, alvo por IP exato, ação de bloqueio, direção de entrada e saída, escopo de todo o tráfego do host) contra um host que esteja em alerta ativo e pertença à rodada da própria equipe.
- **FR-035**: O sistema MUST rejeitar, sem penalidade de pontos, tentativas de bloqueio contra hosts saudáveis (fora de alerta), já criptografados, pertencentes a outra equipe, ou terminais de TI (nunca elegíveis como alvo).
- **FR-036**: O sistema MUST permitir apenas uma regra de bloqueio premiada por host, sem conceder pontuação adicional por duplicação da mesma regra.

**Arquivos virtuais e marcador de proteção**

- **FR-037**: O sistema MUST fornecer um explorador de arquivos virtuais por ativo, exibindo arquivos fictícios pré-existentes e os efetivamente criados durante a rodada, sem qualquer escrita real em sistema de arquivos.
- **FR-038**: O sistema MUST considerar como marcador de proteção válido apenas o nome exato (sem diferenciação de maiúsculas/minúsculas, sem extensão, sem espaços nas extremidades e sem ponto final) definido no cenário; variações com extensão, espaços ou caracteres inválidos MUST criar apenas um arquivo comum sem efeito de proteção.
- **FR-039**: O sistema MUST rejeitar nomes de arquivo contendo separadores de caminho, sequências de navegação de diretório, caracteres de controle ou nomes reservados, e MUST limitar o nome a 64 caracteres e a 50 arquivos criados por ativo.
- **FR-040**: O sistema MUST tratar a criação do mesmo nome normalizado em um ativo como uma operação idempotente, sem conceder pontuação por arquivo individual e sem revelar automaticamente ao jogador se aquele nome específico é a solução — apenas o resultado global de vitória por proteção é comunicado.
- **FR-041**: O sistema MUST, ao abrir um ativo já criptografado, substituir toda a interação disponível por uma tela de resgate fictícia, sem expor ações de rede, criação de arquivos ou qualquer mecanismo de recuperação, pagamento ou link externo.

**SIEM e investigação**

- **FR-042**: O sistema MUST gerar, para cada rodada, aproximadamente 250 a 400 eventos investigativos sintéticos cobrindo uma janela anterior ao início e a evolução da rodada, com volume de ruído e quantidade de pistas essenciais equivalentes entre os três vetores possíveis.
- **FR-043**: O sistema MUST disponibilizar as pistas essenciais à investigação (ação inicial, execução do artefato, distribuição, consulta ao arquivo de proteção e ausência de alteração no paciente zero) desde o início da rodada, independentemente de ações de contenção subsequentes — com a ÚNICA exceção do registro de criptografia de cada host, que só passa a existir quando o host é de fato criptografado (para não antecipar a agenda de ataques), e MUST manter os eventos já disponibilizados acessíveis mesmo que o host relacionado seja isolado ou criptografado posteriormente.
- **FR-044**: O sistema MUST permitir filtrar e pesquisar os eventos do SIEM por intervalo de tempo, host, usuário, IP, fonte, categoria e texto livre, com resultados ordenados temporalmente e paginados, e MUST permitir selecionar eventos como evidências vinculáveis ao painel de investigação.
- **FR-045**: O sistema MUST estruturar, para cada cenário, uma cadeia causal comprovável por combinação de registros (ação inicial do usuário do paciente zero, execução de artefato associada por identificador comum, atividade de distribuição a partir daquele host, consulta ao arquivo de proteção com resultado de existência, ausência de alteração de documentos no paciente zero apesar da distribuição, e ausência do marcador nos demais hosts; o registro de criptografia simulada de um host nasce no instante real em que ele é criptografado), garantindo que a cadeia seja única por rodada e sem uma segunda intrusão igualmente plausível.
- **FR-046**: O sistema MUST incluir eventos benignos plausíveis dos três canais de vetor (e-mail, dispositivo removível, instalação de software) em toda rodada, de modo que a mera presença de um canal não seja suficiente para concluir o vetor correto sem investigação.
- **FR-047**: O sistema MUST tratar identificadores, nomes de eventos e mensagens do SIEM como dados fictícios que nunca revelam diretamente a resposta (proibido usar rótulos como "paciente zero identificado" ou nomear o vetor correto em um campo de correlação).

**Diagnóstico e pontuação**

- **FR-048**: O sistema MUST fornecer um formulário de diagnóstico do incidente com campos para paciente zero (entre os dez PCs), vetor de entrada (uma das três opções), usuário fictício associado, ao menos duas evidências de fontes diferentes e uma justificativa textual de até 1.000 caracteres.
- **FR-049**: O sistema MUST conceder 500 pontos uma única vez por equipe/rodada quando o paciente zero e o vetor informados no diagnóstico estiverem corretos, sem exigir validação semântica da justificativa ou de um conjunto exato de evidências além da checagem de pertencimento à rodada.
- **FR-050**: O sistema MUST rejeitar diagnósticos incorretos com mensagem genérica (sem indicar o campo errado), sem conceder pontos, aplicando um cooldown de 60 segundos entre tentativas e um limite de 3 tentativas por equipe por rodada.
- **FR-051**: O sistema MUST permitir o envio do diagnóstico a qualquer momento da rodada (antes ou depois de eventuais contenções), sem que o envio, por si só, encerre a rodada, e MUST permitir que a equipe obtenha tanto a pontuação de diagnóstico quanto a de vitória por proteção na mesma rodada, desde que ambas as condições sejam satisfeitas antes do encerramento local.
- **FR-052**: O sistema MUST calcular a pontuação de uma equipe exclusivamente pela soma de: 10 pontos por isolamento válido via firewall, 5 pontos por isolamento válido via placa de rede, 500 pontos por diagnóstico correto (uma vez) e 500 pontos por vitória por proteção (uma vez), sem qualquer outro evento capaz de adicionar ou subtrair pontos, e a pontuação nunca deve ser negativa.
- **FR-053**: O sistema MUST atribuir a pontuação à equipe (não a jogadores individuais), mantendo um registro auditável de qual participante realizou cada ação pontuada.

**Classificação e resultados**

- **FR-054**: O sistema MUST ordenar a classificação final de uma sessão por: maior pontuação; em caso de empate, menor quantidade de ativos de negócio criptografados; persistindo o empate, menor tempo de conclusão considerado apenas entre as equipes empatadas que venceram por proteção; persistindo ainda o empate, as equipes compartilham a posição.
- **FR-055**: O sistema MUST exibir, durante a sessão, um placar com nome da equipe, pontuação e estado geral, sem expor gabarito, logs ou detalhes de outras equipes, e MUST disponibilizar resultados definitivos e debriefing completo somente após o encerramento global da sessão.
- **FR-056**: O sistema MUST manter um histórico por equipe e sessão com as melhores pontuações, a versão do cenário utilizada e os parâmetros de dificuldade, sem tratar rodadas distintas como diretamente somáveis ou comparáveis sem contexto.

**Acessibilidade, modal de regras e experiência**

- **FR-057**: O sistema MUST exibir automaticamente, na primeira entrada de um jogador no lobby de cada sessão, um modal obrigatório com as regras do exercício, identificação clara de que se trata de uma simulação, e controles de leitura confirmada, som e redução de animações, sem revelar o nome do marcador de proteção, o caminho exato da solução, a identidade do paciente zero ou o vetor sorteado.
- **FR-058**: O sistema MUST permitir reabrir as regras a qualquer momento durante o jogo através de um controle de ajuda, sem pausar o cronômetro ao fazê-lo.
- **FR-059**: O sistema MUST permitir a navegação e operação completa de todas as funcionalidades do jogo (inspecionar ativos, abrir desktops, gerenciar firewall, consultar SIEM, criar arquivos, enviar diagnóstico) exclusivamente por teclado, com foco visível e retorno de foco ao fechar elementos sobrepostos.
- **FR-060**: O sistema MUST oferecer um modo de redução de movimento que substitui sinalizações pulsantes por contornos fixos, preservando o mesmo significado informativo e o mesmo tempo de reação disponível ao jogador.
- **FR-061**: O sistema MUST fornecer feedback sonoro para os eventos principais do jogo (início de alerta, isolamento confirmado, ação inválida, criptografia, diagnóstico correto, vitória, derrota/timeout) apenas após gesto de ativação do usuário, sempre acompanhado de feedback visual/textual equivalente, e MUST evitar repetir sons para o mesmo evento em caso de reconexão.
- **FR-062**: O sistema MUST funcionar de forma responsiva e legível em resoluções de referência de desktop (1366×768) e celular (390×844), com alvos de toque de no mínimo 44×44 pixels.

**Integridade, concorrência e antifraude**

- **FR-063**: O sistema MUST tratar o servidor como única autoridade sobre tempo de jogo, estados dos ativos e pontuação, nunca aceitando tempo, pontuação ou resultado declarados pelo cliente.
- **FR-064**: O sistema MUST resolver ações concorrentes sobre o mesmo ativo de forma determinística, de modo que apenas o primeiro comando válido confirmado produza efeito e pontuação, e comandos subsequentes recebam o estado atualizado sem efeito adicional.
- **FR-065**: O sistema MUST tratar cada comando de mutação como idempotente por meio de um identificador único de comando: reenviar o mesmo comando com o mesmo conteúdo MUST retornar o resultado original sem repetir a ação, mesmo após o encerramento da rodada; reenviar o mesmo identificador com conteúdo diferente MUST ser rejeitado como conflito.
- **FR-066**: O sistema MUST, ao processar um comando ou evento agendado cujo prazo já foi atingido no momento do processamento, priorizar a expiração/criptografia sobre a ação tardia do jogador.
- **FR-067**: O sistema MUST permitir que um cliente reconecte após perda de conexão de tempo real, obtendo um snapshot atualizado do estado autorizado e retomando a recepção de eventos subsequentes sem duplicar ações, pontos ou efeitos sonoros/visuais já aplicados.
- **FR-068**: O sistema MUST, após uma interrupção não planejada do serviço, restaurar cada sessão em andamento em estado pausado para recuperação, no último tempo de jogo persistido de forma consistente, sem que o tempo de indisponibilidade seja descontado da janela de 10 segundos de qualquer alerta pendente.
- **FR-069**: O sistema MUST impedir qualquer acesso, consulta ou canal de comunicação em tempo real que exponha dados de uma rodada a usuários não associados a ela, validando essa associação no servidor a cada requisição e a cada inscrição em canal.
- **FR-070**: O sistema MUST impedir que qualquer resposta pública, mensagem de canal em tempo real, marcação de página ou erro exponha o gabarito da rodada (paciente zero, vetor, fila futura de eventos) a jogadores.

### Key Entities *(data involved)*

- **Usuário**: Pessoa com conta no sistema — nome de exibição, login normalizado único, papel (Administrador, Facilitador, Jogador), estado ativo/inativo. Pode integrar diferentes equipes ao longo do tempo, mas integra no máximo uma equipe ativa por vez e representa apenas uma equipe por sessão.
- **Equipe**: Grupo de usuários que compete como unidade — nome único, cor/ícone, estado ativo, membros vigentes. É a unidade que acumula pontuação.
- **Sessão (Match)**: Evento competitivo com título, estado de ciclo de vida (rascunho, lobby, em execução, pausada, finalizada ou cancelada), equipes vinculadas, perfil de dificuldade e facilitador(es) responsável(is).
- **Rodada (Run)**: Instância isolada de uma equipe dentro de uma sessão — contém o cenário privado sorteado (paciente zero, vetor de entrada, ordem dos alvos), o relógio de jogo autoritativo, o estado de todos os 13 ativos, a pontuação acumulada e o resultado terminal quando atingido.
- **Ativo**: Computador de negócio, terminal de TI ou servidor ERP dentro de uma rodada — hostname, IP simulado, usuário fictício, papel (PC de negócio, ERP, console de segurança, console de SIEM), condição (normal, em alerta, criptografado), conectividade (conectado, isolado por firewall, placa desativada) e prazo de alerta ativo quando aplicável.
- **Arquivo virtual**: Item criado pelo jogador ou pré-existente em um ativo — nome normalizado, ativo associado, quem e quando criou. Um nome exato específico por rodada funciona como marcador de proteção; os demais são apenas arquivos comuns.
- **Regra de firewall**: Bloqueio simulado ativo contra um host da rodada — alvo (IP), ação, direção, escopo, autor, horário e estado (ativa).
- **Evento agendado**: Ocorrência futura autoritativa do motor de jogo — tipo (início de alerta, criptografia, alerta final do ERP), ativo relacionado, prazo em tempo de jogo, status.
- **Evento de log simulado (SIEM)**: Registro investigativo sintético — horário, fonte, ativo, usuário, tipo de evento, identificadores de correlação e metadados (hash de artefato, processo, IPs), disponível a partir de um instante de tempo de jogo específico.
- **Diagnóstico/Tentativa de investigação**: Submissão de uma equipe com paciente zero indicado, vetor indicado, usuário fictício, evidências selecionadas e justificativa; resultado (correto/incorreto) e horário de envio.
- **Evento de pontuação**: Registro imutável que atribui pontos a uma equipe por um motivo específico (contenção por firewall, contenção por placa, diagnóstico correto, vitória por proteção), com chave de deduplicação que impede dupla contagem do mesmo motivo para o mesmo ativo/equipe/rodada.
- **Evento de domínio**: Registro sequencial e público de tudo que aconteceu numa rodada (alerta iniciado, ativo isolado, ativo criptografado, arquivo criado, pontuação alterada, rodada encerrada, etc.), usado para sincronizar todos os clientes de uma equipe em tempo real.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: Uma sessão com duas equipes elegíveis pode ser criada, iniciada e concluída (por vitória, derrota ou timeout) de ponta a ponta sem intervenção manual no banco de dados ou reinício do serviço.
- **SC-002**: Cadastros de usuários, equipes e o histórico de sessões concluídas permanecem íntegros e consultáveis após um reinício do serviço, sem qualquer perda de dado já confirmado.
- **SC-003**: Em pelo menos 95% das tentativas de contenção realizadas dentro da janela de 10 segundos, todos os membros de uma mesma equipe observam o resultado da ação (isolamento confirmado ou rejeição) refletido em suas telas em até 1 segundo após a confirmação do servidor.
- **SC-004**: Quando dois jogadores da mesma equipe tentam conter o mesmo ativo simultaneamente, exatamente uma contenção e uma pontuação são registradas, em 100% dos casos testados, sem duplicação nem perda da ação.
- **SC-005**: Reenviar o mesmo comando (mesmo identificador e mesmo conteúdo) nunca produz um segundo efeito ou uma segunda pontuação, em 100% dos casos testados, incluindo reenvios após o encerramento da rodada.
- **SC-006**: Um jogador consegue, sem qualquer configuração adicional, identificar hostname, IP e usuário fictício de qualquer ativo em até 2 segundos após inspecioná-lo.
- **SC-007**: Times distintos jogando a mesma sessão nunca têm acesso ao estado, gabarito ou eventos de outra equipe, verificado em 100% das consultas de API, mensagens de canal em tempo real e conteúdo enviado ao navegador.
- **SC-008**: Uma equipe consegue, usando apenas os eventos disponíveis desde o início da rodada, reunir evidências suficientes de pelo menos duas fontes diferentes para sustentar corretamente o paciente zero e o vetor de um cenário de teste, para os três vetores possíveis e em qualquer um dos dez PCs sorteáveis (30 combinações), sem depender de dica adicional além da investigação.
- **SC-009**: Uma tentativa de diagnóstico incorreta nunca revela qual campo específico está errado, e o sistema aplica corretamente o cooldown de 60 segundos e o limite de 3 tentativas por equipe em 100% dos casos testados.
- **SC-010**: A pontuação total de uma equipe ao final de uma rodada corresponde exatamente à soma determinística dos eventos de pontuação permitidos (contenções, diagnóstico, vitória por proteção), verificável de forma auditável a qualquer momento, inclusive após reinício do serviço.
- **SC-011**: Uma sessão interrompida por falha do serviço durante um alerta ativo é restaurada em estado pausado sem que o tempo de indisponibilidade seja descontado do prazo de 10 segundos daquele alerta, em 100% dos casos testados.
- **SC-012**: Um cliente que perde e restabelece a conexão de tempo real durante uma rodada converge para o estado correto (sem pontos, sons ou ações duplicadas) em até 5 segundos após a reconexão.
- **SC-013**: Usuários que navegam exclusivamente por teclado conseguem completar o fluxo completo de uma rodada (inspecionar ativo, conter alerta, investigar no SIEM, enviar diagnóstico, criar arquivo de proteção) sem qualquer ação exclusiva de mouse ou toque.
- **SC-014**: A classificação final de uma sessão com equipes empatadas aplica corretamente os critérios de desempate definidos (ativos criptografados, depois tempo de conclusão entre vencedoras por proteção) em 100% dos casos testados, incluindo o caso de empate persistente com posição compartilhada.
- **SC-015**: Uma sessão suporta pelo menos 10 equipes de até 6 jogadores (60 conexões simultâneas) mantendo os tempos de resposta e sincronização descritos nos critérios acima, validado em teste de carga documentado.

## Assumptions

As decisões abaixo são defaults de produto adotados para fechar lacunas não explicitamente definidas por quem solicitou o exercício; estão documentadas aqui como suposições assumidas para esta especificação, não como requisitos originais:

- O alerta final do ERP é disparado quando os nove PCs de negócio diferentes do paciente zero estiverem todos criptografados; o paciente zero é desconsiderado nessa contagem porque nunca é criptografado.
- A vitória por proteção exige o arquivo de proteção em todos os ativos de negócio ainda não criptografados (os dez PCs de usuários e o ERP); os dois terminais de TI ficam fora dessa verificação e nunca recebem o arquivo de proteção.
- Ativos isolados (por firewall ou placa de rede) continuam acessíveis como consoles locais simulados, permitindo a criação do arquivo de proteção sem necessidade de reconexão à rede.
- Rodadas de equipes diferentes dentro da mesma sessão são independentes: uma equipe terminar não encerra as demais; a sessão como um todo se encerra quando todas as equipes terminam ou o tempo comum expira.
- A vitória por proteção de uma equipe (resultado local) é distinta da posição no ranking da sessão (campeã), que é definida pela pontuação total; vencer localmente não garante o primeiro lugar.
- Cada ativo gera no máximo um prêmio de contenção; não há reconexão, remoção de proteção, remoção de regra de firewall nem recuperação de máquina criptografada no escopo desta especificação.
- Os terminais de TI (firewall e SIEM) permanecem sempre disponíveis, nunca são alvo de ataque e nunca recebem o arquivo de proteção.
- Após o encerramento local de uma rodada (por vitória, derrota ou timeout), ações e pontuação são congeladas; para obter ambos os bônus (diagnóstico e proteção), a equipe deve enviar o diagnóstico antes de aplicar a proteção final que encerraria a rodada.
- Todo cadastro de participantes é controlado por um administrador; não existe fluxo de autorregistro público nesta especificação.
- O cronômetro da partida não avança durante a leitura inicial das regras no lobby; ele começa somente quando o facilitador confirma o início oficial da partida.
- A meta de capacidade (10 equipes, até 6 jogadores cada, 60 conexões simultâneas por sessão) é um alvo de validação em teste, não uma garantia de desempenho contratual.
- Dados pessoais coletados se limitam ao necessário para identificação de jogador, login, associação à equipe e histórico do treinamento; não há coleta de dados reais de clientes, incidentes reais ou credenciais corporativas nos cenários simulados.
