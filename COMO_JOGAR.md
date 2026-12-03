# Como jogar o ACME Ransomware Arena

Este guia explica as regras e o andamento de uma partida. **Não contém spoilers**: a solução, o paciente zero e o vetor de entrada não aparecem aqui, então ele pode ser entregue aos jogadores antes da partida.

## Resumo em 30 segundos

A ACME, uma empresa fictícia, foi invadida e um ransomware está se espalhando pela rede. Cada equipe recebe a sua própria cópia do escritório e tem **até 20 minutos** para:

1. **Conter** as máquinas que começam a ser atacadas, em até 10 segundos.
2. **Investigar** os logs para descobrir por onde o ataque entrou.
3. **Descobrir a fraqueza** do ataque e usá-la para proteger a empresa.

Todas as equipes jogam ao mesmo tempo, cada uma no seu escritório, e o placar define a campeã.

> Tudo é simulado. Nenhum arquivo real é afetado e nada é executado no seu computador.

## Papéis

| Papel | O que faz |
|---|---|
| **Jogador** | Joga pela sua equipe. Vê só o escritório e os dados da própria equipe. |
| **Facilitador** | Cria a sessão, inicia, pausa e encerra a partida, acompanha todas as equipes e conduz o debriefing. |
| **Administrador** | Cadastra usuários e equipes. Não há cadastro aberto: cada jogador recebe login e senha. |

Dentro da equipe não há funções fixas. Vale combinar antes quem cuida do firewall, quem investiga no SIEM e quem coordena.

## O escritório

O mapa é o painel da empresa; não há personagem para mover. Cada equipe tem 13 equipamentos:

| Área | Equipamentos |
|---|---|
| Financeiro | 3 computadores |
| Contabilidade | 2 computadores |
| Recursos Humanos | 4 computadores |
| Secretaria | 1 computador |
| Servidores | 1 servidor **ERP**, o último alvo do ataque |
| Sala de TI | Terminal do **firewall** e terminal do **SIEM**, que nunca são atacados |

Passe o mouse sobre uma máquina para ver hostname, IP, setor e usuário. Clique para abrir a área de trabalho dela.

## Antes de começar

1. Entre com o login e a senha que o administrador passou. Se a senha for temporária, o sistema pede para trocá-la no primeiro acesso.
2. Leia o aviso inicial com as regras e marque **"Li as regras e estou pronto"**.
3. Espere o facilitador iniciar. O relógio só começa a contar nesse momento.

As regras podem ser reabertas a qualquer hora pelo botão **Ajuda**, mas o relógio não para enquanto você lê.

## Durante a partida

### 1. Conter os ataques

Quando uma máquina **começa a piscar em amarelo**, ela está sendo atacada e a equipe tem **10 segundos** para isolá-la. Há duas formas:

| Forma | Como fazer | Pontos |
|---|---|---:|
| **Firewall** | Na sala de TI, abra o terminal do firewall e crie uma regra de bloqueio para o IP da máquina atacada | 10 |
| **Placa de rede** | Abra a máquina, vá em "Placa de rede" e clique em "Desativar placa" | 5 |

- O isolamento só funciona **enquanto a máquina está piscando**.
- Se os 10 segundos acabarem, a máquina fica **vermelha**: foi criptografada e está perdida para o resto da rodada. Ao abri-la, aparece só a tela de resgate.
- Os ataques vêm em **rajadas**: até 3 máquinas podem começar a piscar quase juntas, cada uma com os seus próprios 10 segundos. Dividam as tarefas.
- Cada máquina dá pontos de isolamento **uma única vez**, mesmo que seja isolada de novo.

### 2. O isolamento não dura para sempre

Depois de um tempo sorteado, de 1 a 2 minutos e meio, o agente malicioso desfaz o isolamento. Um aviso aparece na tela, a máquina volta a ficar exposta e, cerca de 20 segundos depois, ela pode ser atacada de novo. Fiquem atentos a esses avisos.

Isolar ganha tempo, mas não resolve o problema. Para resolver de vez, é preciso investigar.

### 3. Investigar no SIEM

O terminal do SIEM, na sala de TI, guarda os logs da rede: e-mails, navegação, dispositivos USB, processos e conexões. Dá para filtrar por horário, máquina, usuário, IP, fonte e texto.

Com os logs, a equipe deve descobrir:

- o **paciente zero**: a máquina usada pelo atacante para espalhar o ransomware;
- o **vetor de entrada**: como o ataque chegou até ela (**phishing**, **pendrive contaminado** ou **software pirata**).

Dicas:

- Uma máquina que parece normal pode esconder pistas importantes. Aparência não prova que ela não foi comprometida.
- Há ruído de propósito: e-mails, downloads e pendrives legítimos também aparecem nos logs. Procure a cadeia de eventos que liga uma ação do usuário ao que aconteceu depois.
- Compare horários, usuários, processos e identificadores que se repetem entre registros de fontes diferentes.

### 4. Enviar o diagnóstico

No painel de investigação, informe o paciente zero e o vetor de entrada. Anexar evidências do SIEM e escrever uma justificativa é opcional, mas ajuda no debriefing.

- Diagnóstico correto: **+500 pontos**.
- A equipe tem **3 tentativas**. Depois de cada erro é preciso esperar **60 segundos**.
- Quando o diagnóstico está errado, o jogo não diz qual campo errou.

### 5. Proteger a empresa

O ataque tem uma **fraqueza** que pode ser descoberta pela investigação. Ao descobri-la, a equipe consegue proteger as máquinas pela área de trabalho de cada uma, sem precisar de nenhuma ferramenta externa.

- Uma máquina protegida **deixa de ser atacada**, mesmo que o isolamento dela seja desfeito.
- Para valer, a proteção precisa estar em **todos os computadores e no ERP que ainda não foram criptografados**, incluindo os que estão isolados. Máquinas já perdidas não contam.
- Proteger todos os sobreviventes: **+500 pontos**.
- O jogo não avisa se uma máquina específica ficou protegida. Ele só avisa quando a proteção da empresa inteira estiver completa.

## Como a rodada termina

| Resultado | Quando acontece |
|---|---|
| **Vitória** | A proteção está completa **e** o diagnóstico do SIEM foi acertado. Pode ser antes dos 20 minutos. |
| **Derrota** | O servidor ERP é criptografado. Ele só vira alvo depois que todos os computadores atacáveis caírem. |
| **Tempo esgotado** | Os 20 minutos acabam sem vitória nem derrota. A pontuação conquistada é mantida. |

Quando a rodada termina, as ações e os pontos da equipe congelam. Uma equipe terminar não encerra a partida das outras: a sessão acaba quando todas terminarem ou o tempo acabar.

## Pontuação

| Ação | Pontos |
|---|---:|
| Isolar uma máquina pelo firewall | 10 |
| Isolar uma máquina pela placa de rede | 5 |
| Diagnóstico correto (paciente zero + vetor) | 500 |
| Proteção completa da empresa | 500 |

Ninguém perde pontos: erros, máquinas perdidas e tempo esgotado só deixam de somar. A pontuação é da equipe, não de cada jogador.

**Classificação:** vence a equipe com mais pontos. Em caso de empate, ganha a que perdeu menos máquinas. Persistindo o empate, ganha a que concluiu o desafio mais rápido, valendo apenas para equipes que venceram.

## Para o facilitador

1. O administrador cadastra os usuários e as equipes, com pelo menos 2 equipes e 1 jogador em cada.
2. Crie a sessão, vincule as equipes e acompanhe no lobby quem já confirmou a leitura das regras.
3. Inicie a partida. Se alguém faltar, dá para começar mesmo assim, confirmando na tela.
4. Durante o jogo você pode pausar e retomar todas as equipes ao mesmo tempo, e acompanhar cada uma pelo monitor. O **modo telão** mostra o placar para a plateia e destaca a ordem em que as equipes concluíram o desafio.
5. Na área privada do facilitador está o gabarito de cada equipe. Ele serve para o debriefing; não mostre aos jogadores durante a partida.
6. Se o servidor cair, a sessão volta pausada no ponto em que estava. Retome quando todos estiverem prontos.

### Sugestões para o debriefing

- Como a equipe se organizou nos primeiros minutos e o que mudou depois das primeiras rajadas?
- Quais registros levaram ao paciente zero? Que evidências de fontes diferentes sustentam o diagnóstico?
- Por que isolar não bastava? Qual a diferença entre **conter**, **investigar** e **proteger**?
- Lembre aos participantes que a "fraqueza" do jogo é **fictícia** e não protege contra nenhum ransomware real. Interromper a criptografia também não significa que a intrusão foi erradicada: em um incidente real, ainda viriam erradicação, recuperação e lições aprendidas.
