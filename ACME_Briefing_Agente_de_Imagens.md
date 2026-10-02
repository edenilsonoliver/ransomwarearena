# ACME Ransomware Arena — Briefing para agente de criação de imagens

**Versão:** 1.0 · **Data:** 28/09/2026 · **Idioma:** português do Brasil

**Objetivo:** orientar um agente especializado em imagens a produzir o conjunto visual de um jogo web em pixel art, pronto para integração pelos desenvolvedores.

Este documento é autossuficiente para a criação artística. Complementa `ACME_Ransomware_Arena_Especificacao.md`; não altera suas regras. A entrega desta tarefa é o conjunto de imagens e sua documentação, não a implementação do aplicativo.

## 1. Como usar este briefing

Entregue este arquivo ao agente de imagens e peça que siga as etapas da seção 9. O agente deve começar pela referência visual e pelo computador-base, depois derivar os demais assets mantendo o mesmo estilo.

O agente de desenvolvimento recebe posteriormente o pacote de imagens, o inventário e a especificação funcional. Ele monta o cenário, posiciona as áreas clicáveis, cria a interface e implementa animações e estados.

**Não considerar o trabalho concluído com uma única ilustração bonita do escritório.** O jogo precisa de objetos independentes, reutilizáveis e identificados por nome de arquivo.

## 2. Contexto suficiente para desenhar

ACME é uma empresa fictícia em um exercício de resposta a incidentes. Os jogadores inspecionam computadores, consultam um SIEM e utilizam um firewall simulado. Máquinas ameaçadas exibem um alerta com 10 segundos para resposta; máquinas perdidas mostram uma tela de resgate fictícia.

O mapa contém exatamente:

| Ambiente | Equipamentos |
|---|---|
| Financeiro | 3 computadores sobre mesas |
| Contabilidade | 2 computadores sobre mesas |
| Recursos Humanos | 4 computadores sobre mesas |
| Secretaria | 1 computador sobre mesa |
| Sala de TI separada | 1 terminal de segurança/firewall e 1 terminal do SIEM |
| Espaço técnico | 1 servidor ERP em rack |
| **Total** | **12 computadores de mesa e 1 servidor** |

Os dez computadores de negócio compartilham o mesmo modelo-base. Os dois terminais de TI podem ter aparência própria. Um computador visualmente normal pode estar envolvido na origem do ataque: **não criar desenho, brilho, cor ou marca que revele o paciente zero**.

Não inserir nomes de arquivos secretos, respostas de investigação, nomes de malware ou pistas nas imagens. As evidências são apresentadas pelo software. Não é necessário conhecer o gabarito para desenhar.

## 3. Direção de arte obrigatória

### 3.1 Estética

- Pixel art retrô inspirada em jogos de computador dos anos 1980.
- Escritório corporativo reconhecível: monitores CRT, gabinetes bege, teclados, mesas, cadeiras, arquivos, plantas e divisórias.
- Vista superior com leve inclinação frontal, típica de RPG 2D. Ver topo e pequena face frontal dos móveis.
- Grade retangular: paredes horizontais e verticais. **Não transformar a planta em um losango isométrico.**
- Câmera ortográfica, sem ponto de fuga, profundidade de campo ou distorção de lente.
- Luz vinda do alto à esquerda; sombras curtas para baixo à direita.
- Formas claras, contornos escuros de 1 pixel lógico, poucos tons por material.
- Sensação de escritório cotidiano que passa a uma emergência; evitar estética de guerra, terror gráfico ou cidade cyberpunk.
- Sem fotorrealismo, render 3D, pintura suave, gradientes contínuos, desfoque ou brilhos volumétricos.

### 3.2 Paleta

| Aplicação | Cor |
|---|---|
| Contorno e fundo profundo | `#151827` |
| Painéis e sombra fria | `#242B40` |
| Mobiliário/piso cinza | `#69738C` |
| Texto de referência e pontos claros | `#F1F5FF` |
| Seleção/interação | `#59DCE8` |
| Sucesso de ação | `#79DF96` |
| Alerta | `#FFD166` |
| Erro/criptografia | `#FF737D` |
| Gabinete bege, apoio | `#CBBE9B` |
| Madeira, apoio | `#8B624A` |
| Sombra de madeira, apoio | `#594338` |
| Plantas, apoio | `#4F8965` |

Usar essa paleta como referência fixa. Registrar tons adicionais indispensáveis. Não mudar a temperatura, o contraste ou o material dos objetos entre lotes. Cores de estado vêm acompanhadas de símbolos; evitar peças cujo significado dependa apenas de distinguir vermelho de verde.

### 3.3 Escala e exportação

| Item | Contrato |
|---|---|
| Tile básico | 32 × 32 pixels lógicos |
| Mapa de referência | 960 × 640 pixels lógicos, grade 30 × 20 |
| Computador | Canvas de 32 × 32 |
| Mesa | Canvas de 64 × 64 |
| Cadeira | Canvas de 32 × 32 |
| Armário e rack ERP | Canvas de 32 × 64 |
| Ícones | Canvas de 16 × 16 |
| Formato de integração | PNG RGBA, perfil sRGB |
| Ampliação para apresentação | 2× ou 4×, sempre por vizinho mais próximo |

“Pixel lógico” significa o tamanho-base em que o desenho deve funcionar. Uma geração de 1024 pixels com aparência quadriculada não equivale automaticamente a um sprite utilizável de 32 pixels.

Se a ferramenta não gerar dimensões exatas, produzir a melhor fonte disponível e declarar a normalização pendente. Finalizar/exportar com ferramentas permitidas no ambiente, verificar a legibilidade no tamanho-base e registrar dimensões reais. Não afirmar que o arquivo está pronto para integração sem conferir suas propriedades.

Assets devem manter tamanho de canvas, posição e escala constantes entre variantes. Não recortar cada estado no limite do desenho, pois isso faria o computador saltar ao mudar de estado.

### 3.4 Transparência e composição

- Objetos e ícones: fundo verdadeiramente transparente, canal alfa.
- Pisos e paredes preenchidas: tiles opacos que se encaixam sem emendas indesejadas.
- Pranchas de apresentação: fundo opaco permitido, pois não são sprites de produção.
- Não desenhar xadrez de transparência, borda branca, marca d’água ou texto explicativo dentro dos arquivos finais.
- Preferir alfa 0/255 em sprites; sombras pixeladas discretas, sem halo de recorte.
- Mesas devem sair sem computador ou cadeira incorporados. Computadores devem sair sem mesa. Cada peça ocupa sua própria camada.
- Orientação única no MVP: estações vistas de frente na câmera definida. Não produzir rotações desnecessárias.

## 4. Planta do escritório e imagem de referência

O mapa deve permitir contar e reconhecer todos os equipamentos. Não incluir pessoas jogáveis, andares adicionais, telas extras de decoração que pareçam ativos ou corredores que escondam máquinas.

### 4.1 Organização espacial

Grade de referência de 30 colunas por 20 linhas, origem no canto superior esquerdo. As regiões abaixo são reservas de composição; paredes, portas e áreas clicáveis serão montadas pelo desenvolvedor.

| Zona | Colunas | Linhas | Conteúdo |
|---|---|---|---|
| Financeiro | 1–9 | 1–9 | 3 estações |
| Contabilidade | 10–18 | 1–9 | 2 estações |
| RH | 19–28 | 1–9 | 4 estações |
| Corredor principal | 1–28 | 10–11 | Circulação visual |
| Secretaria | 1–9 | 12–18 | 1 estação e entrada próxima |
| TI | 10–22 | 12–18 | 2 terminais, em sala separada |
| ERP | 23–28 | 12–18 | 1 rack em espaço técnico |

Margem externa nas bordas da grade. Portas conectam os espaços ao corredor. Não cobrir computadores com paredes de primeiro plano. Para a arte, reservar espaços de identificação acima dos equipamentos; o texto real será sobreposto pelo aplicativo.

### 4.2 Posições sugeridas dos computadores

Centros aproximados em unidades da grade; servem para organizar a prancha, não são coordenadas extraídas de uma imagem gerada. Ajustes pequenos são possíveis se preservarem contagem e legibilidade.

| Identificador usado pelos desenvolvedores | Centro `(coluna, linha)` |
|---|---|
| FIN-01 | `(3, 3)` |
| FIN-02 | `(7, 3)` |
| FIN-03 | `(5, 7)` |
| CTB-01 | `(12, 4)` |
| CTB-02 | `(16, 7)` |
| RH-01 | `(21, 3)` |
| RH-02 | `(26, 3)` |
| RH-03 | `(21, 7)` |
| RH-04 | `(26, 7)` |
| SEC-01 | `(5, 15)` |
| TI-SEC | `(13, 15)` |
| TI-SIEM | `(19, 15)` |
| ERP-01 | `(25, 15)` |

Não gravar esses identificadores no PNG dos objetos. O mapa de referência pode ter uma cópia anotada para apresentação; a anotação não integra o asset de produção.

### 4.3 Separação entre referência e mapa de produção

Entregar `reference_office_overview.png` mostrando a composição completa e saudável. Esse arquivo demonstra o resultado desejado, mas não será usado como um fundo com todos os computadores presos à imagem.

O mapa de produção será montado com tiles e objetos separados. Dessa forma, cada PC pode piscar, mudar de aparência, receber um clique ou abrir um desktop sem regenerar o escritório.

## 5. Inventário obrigatório de imagens

Os nomes abaixo são contratuais. O agente pode produzir variantes adicionais, mas deve identificar claramente o que é obrigatório e o que é opcional.

### 5.1 Computadores e ERP

Diretório: `assets/sprites/`.

| Arquivo | Tamanho-base | Conteúdo |
|---|---|---|
| `pc_normal.png` | 32 × 32 | CRT bege com tela discretamente acesa, teclado e gabinete compacto; sem mesa |
| `pc_alert.png` | 32 × 32 | Mesmo objeto, tela âmbar; mesma geometria, sem contador desenhado |
| `pc_encrypted.png` | 32 × 32 | Mesmo objeto, tela vermelha com pequeno cadeado sem letras |
| `terminal_firewall.png` | 32 × 32 | Estação de TI com símbolo simples de escudo na tela |
| `terminal_siem.png` | 32 × 32 | Estação de TI com barras/linhas abstratas de eventos, sem texto |
| `erp_normal.png` | 32 × 64 | Rack com portas, unidade frontal e indicadores discretos |
| `erp_alert.png` | 32 × 64 | Mesmo rack com sinalização âmbar |
| `erp_encrypted.png` | 32 × 64 | Mesmo rack com sinalização vermelha e cadeado |

Não criar modelo exclusivo para cada setor: reutilizar `pc_normal.png` e seus estados nos dez PCs. Variações decorativas ficam nos móveis, não na identidade do computador.

### 5.2 Mobiliário

Diretório: `assets/furniture/`. Todos transparentes.

| Arquivo | Tamanho-base | Conteúdo |
|---|---|---|
| `desk_standard.png` | 64 × 64 | Mesa de madeira, área superior livre para sobrepor PC |
| `desk_it.png` | 64 × 64 | Mesa técnica, mesma escala e perspectiva |
| `chair_office.png` | 32 × 32 | Cadeira vista na mesma câmera |
| `cabinet_documents.png` | 32 × 64 | Armário baixo/alto de documentos, sem letras |
| `plant_office.png` | 32 × 32 | Planta em vaso |
| `printer_office.png` | 32 × 32 | Impressora sem tela semelhante a outro PC |

### 5.3 Tiles de ambiente

Diretório: `assets/tiles/`. Cada arquivo tem 32 × 32 pixels.

| Arquivos | Quantidade | Função |
|---|---:|---|
| `floor_office_a.png`, `floor_office_b.png` | 2 | Piso alternável, sem marcação de setor |
| `floor_it.png` | 1 | Piso técnico, mesma escala |
| `wall_horizontal.png`, `wall_vertical.png` | 2 | Segmentos contínuos de parede |
| `wall_corner_nw.png`, `wall_corner_ne.png`, `wall_corner_sw.png`, `wall_corner_se.png` | 4 | Cantos compatíveis |
| `wall_tee_n.png`, `wall_tee_e.png`, `wall_tee_s.png`, `wall_tee_w.png` | 4 | Junções T, nome indicando direção do braço |
| `wall_cross.png` | 1 | Junção de quatro segmentos |
| `wall_end_n.png`, `wall_end_e.png`, `wall_end_s.png`, `wall_end_w.png` | 4 | Terminações; direção indica segmento conectado |
| `door_horizontal_open.png`, `door_vertical_open.png` | 2 | Vãos de porta compatíveis com paredes |

Para as junções T, um `wall_tee_n` possui barra horizontal e braço ao norte; documentar por diagrama na prancha se necessário. Todas as conexões devem encontrar a mesma posição na borda do tile. Os vãos podem usar transparência para revelar o piso abaixo. Montar uma amostra de encaixe antes de concluir o lote.

### 5.4 Ícones e indicadores

Diretório: `assets/icons/`. Cada arquivo tem 16 × 16, transparente.

| Arquivos | Uso |
|---|---|
| `icon_warning.png` | Triângulo de alerta |
| `icon_shield.png` | Isolamento por firewall |
| `icon_cable_off.png` | Placa de rede desativada |
| `icon_lock.png` | Criptografia |
| `icon_network.png` | Configuração de rede |
| `icon_logs.png` | SIEM |
| `icon_file.png`, `icon_folder.png` | Arquivos e pastas genéricos |
| `icon_clock.png` | Tempo |
| `icon_trophy.png` | Resultado/classificação |
| `icon_audio_on.png`, `icon_audio_off.png` | Controle sonoro |
| `icon_help.png` | Ajuda |

Esses ícones formam um conjunto único de espessura, escala e contraste. Não desenhar palavras. Arquivos comuns e arquivo da solução usam o mesmo ícone genérico.

### 5.5 Ilustrações de interface

Diretório: `assets/illustrations/`. Imagens decorativas com fundo transparente, sem tipografia embutida.

| Arquivo | Tamanho-base | Conteúdo |
|---|---|---|
| `incident_intro.png` | 256 × 128 | CRT com alerta e cabo, para apoiar o modal inicial |
| `ransom_lock.png` | 128 × 128 | Cadeado digital para tela de resgate fictícia |
| `result_success.png` | 128 × 128 | Escudo, check e computador íntegro |
| `result_failure.png` | 128 × 128 | Rack e cadeado, sem destruição física |
| `result_timeout.png` | 128 × 128 | Relógio e pequeno marcador de atenção |

As ilustrações ocupam somente uma parte do modal. Deixar espaço para o aplicativo apresentar texto, botões e instruções. Não gerar modal inteiro como imagem de produção.

### 5.6 Pranchas de referência

Diretório: `references/`. Não são assets interativos.

- `reference_style_board.png`: paleta, PC-base, mesa, rack e amostra de ícones.
- `reference_office_overview.png`: escritório completo, com a contagem correta.
- `reference_gameplay_alert.png`: composição com um PC em alerta e exemplo de área reservada ao HUD.
- `reference_desktop_and_firewall.png`: duas vistas demonstrativas de painéis.
- `reference_siem.png`: composição demonstrativa de tabela e filtros.
- `reference_intro_modal.png`: hierarquia visual do modal inicial, com espaço livre para regras.

Pranchas podem usar rótulos de apresentação aplicados separadamente, se houver ferramenta apropriada. O texto preciso, tabelas e alinhamentos funcionais são responsabilidade do frontend; imagens geradas não servem de contrato de conteúdo.

## 6. Estados e camadas para integração

| Situação | Imagem-base | Complemento criado pelo app |
|---|---|---|
| PC normal | `pc_normal.png` | Hostname e área clicável |
| PC em alerta | `pc_alert.png` | Contorno pulsante, ícone e contador de 10 s |
| PC isolado pelo firewall | `pc_normal.png` | `icon_shield.png` + rótulo |
| Placa desativada | `pc_normal.png` | `icon_cable_off.png` + rótulo |
| PC criptografado | `pc_encrypted.png` | Rótulo; clique abre tela de resgate |
| ERP | Variante `erp_*` correspondente | Mesmos indicadores externos de estado |
| Arquivo criado | Sem mudança automática do sprite | Atualização da listagem de arquivos |

**Ordem de camadas:** piso → paredes de fundo → mobiliário → equipamentos → indicadores → textos/áreas interativas → painéis e modais. Paredes da frente não podem encobrir equipamentos.

Animação de alerta deve ser controlada pelo app, não um GIF com contador gravado. O mesmo vale para cronômetro global, brilho de seleção e transições de resultado. O usuário poderá reduzir movimento; o sprite estático precisa continuar compreensível.

Não produzir um sprite diferente para “paciente zero” ou “imune”. Não indicar visualmente que um arquivo específico é a solução. Não gravar IPs, nomes, pontos ou usuários nos sprites.

## 7. Elementos que ficam com o agente de desenvolvimento

| Elemento | Implementação esperada |
|---|---|
| Botões, campos, tabelas e janelas | HTML/CSS acessível |
| Tipografia | Fonte real no navegador; pixelada nos títulos, legível no corpo |
| Nome ACME e textos das salas | Texto renderizado pelo app |
| Hover, foco, tooltips e hitboxes | Componentes interativos |
| Firewall e SIEM | Formulários, listas e filtros reais |
| Relógios e pontuação | Dados recebidos do servidor |
| Alertas visuais | CSS e estado do jogo; sem flashes rápidos |
| Sons | Arquivos de áudio produzidos/licenciados separadamente |

O agente de imagens não precisa produzir áudio, código, tabelas rasterizadas ou um jogo funcionando. Deve entregar arte que facilite essas implementações.

## 8. Prompts prontos para geração

Use o prompt-base em todos os lotes, seguido do pedido específico. Anexe a referência visual selecionada e o PC-base em cada nova geração relevante. Descrever “o mesmo estilo” sem fornecer a referência não é suficiente quando a ferramenta permite imagens de referência.

### 8.1 Prompt-base

> Crie arte para ACME Ransomware Arena, um jogo web educativo de resposta a incidentes em uma empresa fictícia. Estilo pixel art retrô inspirado em jogos de computador dos anos 1980, escritório com monitores CRT bege, móveis de madeira e equipamento técnico. Vista superior com leve inclinação frontal em câmera ortográfica, grade retangular, sem planta isométrica em losango. Luz no alto à esquerda, sombras pixeladas curtas para baixo à direita. Formas simples legíveis em tamanho pequeno, contornos escuros consistentes, sem suavização. Use a paleta do briefing e mantenha perspectiva, escala e materiais da imagem de referência. Sem palavras, números, letras, logotipos de fabricantes, marcas d’água, desfoque, fotorrealismo, render 3D ou gradientes suaves. A imagem deve cumprir o tipo de entrega solicitado: referência de composição ou objeto isolado com transparência real.

### 8.2 Referência geral do escritório

> Gere uma imagem de referência completa do escritório, proporção 3:2. Na metade superior: financeiro com exatamente três estações, contabilidade com exatamente duas, RH com exatamente quatro. Na metade inferior: secretaria com exatamente uma estação; sala de TI separada com exatamente dois terminais, um com símbolo abstrato de escudo e outro com linhas abstratas de logs; espaço técnico com exatamente um servidor em rack. Total: doze computadores de mesa e um rack. Reserve corredor horizontal entre as metades. Mantenha todos os equipamentos visíveis, sem pessoas, sem telas adicionais de decoração e sem textos. Estado cotidiano saudável. Mesas separadas e composição apropriada a mapa clicável. Esta é uma referência, não o único asset do jogo.

### 8.3 Computador-base isolado

> Gere somente um computador corporativo retrô, com monitor CRT bege, gabinete compacto e teclado, sem mesa nem cadeira. Tela discretamente acesa, sem caracteres. Objeto completo centralizado, câmera e iluminação do briefing, fundo transparente verdadeiro. Silhueta simples para normalização em canvas de 32 × 32 pixels lógicos. Este será o modelo compartilhado pelos dez computadores de usuários; preserve a referência para todas as variantes.

### 8.4 Variantes do computador

Executar um pedido por estado, fornecendo `pc_normal.png` como referência de edição.

> Edite o computador fornecido preservando exatamente geometria, posição, canvas, gabinete, teclado, iluminação e transparência. Altere somente a tela para o estado [ALERTA ÂMBAR / CRIPTOGRAFADO VERMELHO COM PEQUENO CADEADO]. Não acrescente texto, números, mesa ou fundo. Não redesenhe o computador. O resultado deve poder substituir a imagem original sem deslocamento perceptível.

### 8.5 Terminais de TI e servidor

> Usando a referência visual, crie [UM TERMINAL DE FIREWALL / UM TERMINAL DE SIEM / UM RACK ERP]. Para o firewall, usar pequeno escudo na tela; para SIEM, linhas abstratas sem texto. Para o rack, manter proporção de 32 × 64 pixels lógicos e indicadores discretos. Um objeto por imagem, completo, sem cenário, com transparência real. Mesma câmera, luz, paleta e densidade de pixels dos computadores.

Depois gerar variantes do rack por edição do original, mudando apenas os indicadores de estado.

### 8.6 Móveis

> Crie somente [NOME DO MÓVEL], sem outros objetos anexados, na câmera e paleta da referência. Se for mesa, deixe o tampo livre para sobrepor computador depois; não incorporar monitor, teclado ou cadeira. Fundo transparente verdadeiro, margem consistente, objeto inteiro sem cortes. Tamanho lógico pretendido: [LARGURA × ALTURA]. Arte reutilizável em um tilemap de escritório.

### 8.7 Pisos e paredes

> Crie um tile de [TIPO], para grade de 32 × 32 pixels lógicos. Câmera e paleta idênticas às referências. Para piso, padrão discreto e repetível nas quatro bordas. Para parede, alinhe o segmento às posições de conexão já estabelecidas nos tiles anteriores. Sem objetos, textos, perspectiva em losango ou sombra externa que gere emendas. Preserve a espessura de parede e a direção de iluminação da família.

Não confiar na geração para garantir encaixe matemático: montar e inspecionar a repetição antes da entrega. Se necessário, finalizar com edição apropriada permitida pelas ferramentas disponíveis.

### 8.8 Ícones

> Crie um ícone de [FUNÇÃO] para um jogo corporativo retrô. Tamanho lógico 16 × 16, forma imediatamente reconhecível, poucos detalhes, contorno escuro e acento da paleta. Fundo realmente transparente, sem letras, sem borda de botão, sem cenário. Mantenha a mesma escala visual e espessura dos demais ícones fornecidos como referência.

### 8.9 Ilustrações de modais e resultados

> Crie somente a ilustração decorativa [ALERTA INICIAL / CADEADO DE RESGATE / SUCESSO / DERROTA / TEMPO ESGOTADO] em pixel art coerente com o escritório. Fundo transparente, dimensões lógicas conforme inventário. Sem palavras, botões, valores, instruções, QR codes ou links. A interface exibirá o texto separadamente. Tom de simulação corporativa, sem terror gráfico.

### 8.10 Pranchas de interface

> Crie uma referência visual de [TELA], usando os assets já selecionados. Mostre a organização das áreas: mapa, barra superior, avisos e painel de trabalho. Reserve superfícies lisas para textos e controles que serão implementados em HTML. Evite inventar informações de investigação. Priorize legibilidade, espaço e hierarquia; não use texto gerado como conteúdo final. Esta imagem é um mockup de referência, não uma interface executável.

## 9. Processo de produção

1. **Definir a referência:** gerar prancha visual inicial e PC-base. Selecionar uma direção coerente com o briefing e registrá-la; não é necessário interromper cada lote para pedir aprovação, salvo se o usuário solicitar.
2. **Fixar o conjunto-base:** finalizar PC normal, mesa e rack. Inspecionar em tamanho lógico e em ampliação inteira.
3. **Derivar estados:** editar os originais para alerta/criptografia, mantendo geometria e posição. Evitar gerar cada estado do zero.
4. **Produzir os ambientes:** móveis e tiles. Conferir encaixes em uma pequena montagem.
5. **Produzir ícones e ilustrações:** seguir inventário, sem textos embutidos.
6. **Montar referência do escritório:** compor os objetos produzidos quando houver ferramenta adequada. Se gerar a cena inteira, verificar contagem e admitir diferenças em relação aos assets reais.
7. **Preparar pranchas de interface:** mostrar direção de layout, sem substituir componentes funcionais por imagens.
8. **Validar e empacotar:** confirmar dimensões, transparência, nomes, consistência e completude. Entregar pacote e inventário.

Usar lotes pequenos. Não pedir dezenas de objetos minúsculos em uma única imagem e assumir que poderão ser extraídos com qualidade. Preferir PNGs individuais; spritesheet é uma exportação opcional posterior, montada de forma determinística com coordenadas documentadas.

Se a ferramenta só entrega imagens soltas e não consegue exportar, recortar ou empacotar: entregar as fontes existentes, identificar claramente as pendências e fornecer as instruções de acabamento ao desenvolvedor. Nunca apresentar uma prancha com fundo xadrez desenhado como sprites transparentes prontos.

## 10. Estrutura e documentação da entrega

Entregar um pacote `acme_visual_assets_v1.zip`, se as ferramentas permitirem, contendo:

| Caminho | Conteúdo |
|---|---|
| `assets/sprites/` | Computadores, terminais e ERP |
| `assets/furniture/` | Móveis e decoração |
| `assets/tiles/` | Pisos, paredes, junções e portas |
| `assets/icons/` | Ícones independentes |
| `assets/illustrations/` | Arte para modais e resultados |
| `references/` | Pranchas de direção visual e composição |
| `sources/` | Fontes de geração/edição disponíveis, se existirem |
| `asset-manifest.json` | Inventário técnico dos arquivos reais |
| `ART_DIRECTION.md` | Paleta, câmera, escala, camadas e orientações de uso |
| `PROVENANCE.md` | Ferramentas, referências utilizadas e condições conhecidas de uso |
| `QA.md` | Verificações realizadas e pendências |

Não inventar arquivos editáveis, origem, licença ou direitos de uso. Se a ferramenta não produzir fonte editável, registrar isso. Não declarar “domínio público” ou exclusividade sem fundamento.

### 10.1 Exemplo de entrada do manifesto

Este é um exemplo de formato; preencher medidas e verificação somente depois de inspecionar o arquivo real.

```json
{
  "id": "pc_normal",
  "path": "assets/sprites/pc_normal.png",
  "kind": "sprite",
  "logicalWidth": 32,
  "logicalHeight": 32,
  "pixelWidth": 32,
  "pixelHeight": 32,
  "scale": 1,
  "alphaVerified": true,
  "anchor": {"x": 0.5, "y": 1},
  "orientation": "front_top_down",
  "family": "business_pc",
  "state": "normal",
  "status": "ready"
}
```

Âncora normalizada `(0.5, 1)` corresponde ao centro inferior do canvas; usar a mesma em todas as variantes de um objeto. `status` deve distinguir `ready`, `reference_only` e `needs_finishing`. Não incluir uma imagem de referência na lista de sprites prontos.

Entregar arquivos-base 1× quando houver acabamento adequado. Cópias 2×/4× são opcionais, nomeadas com sufixo claro. Não misturar resoluções silenciosamente no mesmo diretório.

## 11. Checklist de aceite artístico

- [ ] O mapa de referência contém exatamente 10 PCs de negócio, 2 terminais de TI e 1 rack ERP.
- [ ] Sala de TI separada e setores reconhecíveis pela organização, mesmo sem textos rasterizados.
- [ ] Computadores, móveis, ícones e servidor compartilham câmera, paleta e iluminação.
- [ ] Nenhum asset revela paciente zero, nome do arquivo secreto ou vetor de entrada.
- [ ] Todos os arquivos obrigatórios foram entregues ou identificados como pendentes.
- [ ] Sprites e ícones têm transparência real, sem xadrez desenhado ou halos.
- [ ] As dimensões reais correspondem ao manifesto.
- [ ] Variantes normal/alerta/perdido mantêm canvas, escala e alinhamento.
- [ ] Pisos e paredes encaixam em uma montagem de teste, sem fissuras.
- [ ] Mesa, cadeira e computador são peças separadas.
- [ ] Símbolos de estado continuam reconhecíveis em tamanho pequeno e sem depender só da cor.
- [ ] Não há números de cronômetro, IPs, usuários, pontuação ou texto de regras incorporados aos sprites.
- [ ] A interface terá superfícies suficientes para texto legível em HTML.
- [ ] Pranchas de referência estão separadas dos assets de produção.
- [ ] Referências externas e condições conhecidas de uso estão registradas, sem licenças inventadas.
- [ ] O pacote não afirma conter áudio, código funcional ou arquivos editáveis que não foram produzidos.

## 12. Prompt único para iniciar o agente

> Você é o agente de criação de imagens de ACME Ransomware Arena. Execute o briefing deste arquivo e produza os assets visuais de um jogo web em pixel art retrô dos anos 1980. Comece por uma referência de direção de arte e um computador-base; depois derive as demais imagens usando essas referências. Entregue objetos separados e reutilizáveis, com transparência real, perspectiva consistente, dimensões verificadas e nomes conforme o inventário. O escritório terá dez PCs de negócio, dois terminais de TI e um servidor ERP. Não revele segredos do jogo e não incorpore textos, cronômetros ou botões funcionais nos sprites. Produza também as pranchas de composição, distinguindo-as dos assets prontos para produção. Use ferramentas disponíveis de geração e acabamento, registre limitações honestamente e entregue o pacote organizado com manifesto, direção de arte, procedência e checklist. Não encerre o trabalho após gerar somente uma ilustração geral do escritório.

