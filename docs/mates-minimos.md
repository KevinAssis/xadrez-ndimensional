# Material mínimo para xeque-mate

A tabela considera um rei atacante, um rei defensor isolado, tabuleiro retangular livre, eixos de tamanho pelo menos dois e a regra de último rei. Cada célula indica o menor número de peças adicionais daquela família que permite montar um mate em alguma posição. Os testes usam seis casas por eixo. Um tabuleiro menor pode ter menos espaço para a montagem.

| Peça além do rei | 2D | 3D | 4D |
|---|---:|---:|---:|
| Dama | 1 | 1 | 1 |
| Amazona | 1 | 1 | 1 |
| Torre | 1 | 2 | 3 |
| Bispo | 2 | 2 | 4 |
| Cavalo | 2 | 2 | 4 |
| Unicórnio | sem movimento | 4 | 3 |
| Balão | sem movimento | sem movimento | 8 |

A dama precisa de apoio no exemplo. Coloque o rei defensor na origem, a dama em (1,0,…) e o seu rei em (2,0,…). A dama dá xeque e cobre as fugas. O seu rei impede que o defensor capture a dama. Uma dama distante e sem apoio deixa uma fuga lateral ou diagonal ao longo da vizinhança do rei em tabuleiro livre.

A tabela mede possibilidade de mate. Em 2D, por exemplo, dois cavalos conseguem montar uma posição de mate, mas o defensor pode evitar esse desfecho com jogo correto. A regra de posição morta exige impossibilidade de mate por qualquer sequência legal. [FIDE, artigo 5.2.2](https://handbook.fide.com/chapter/e012023) e [exemplo dos dois cavalos](https://support.chess.com/en/articles/8705277-what-does-insufficient-mating-material-mean).

## Combinações mistas e exemplos

Nas coordenadas abaixo, cada dígito representa um eixo na ordem X, Z, Y, W. O defensor está na origem e tem a vez. O rei atacante fica em 20, 200 ou 2000, salvo indicação em contrário. As letras T, B, C, U e L representam torre, bispo, cavalo, unicórnio e balão.

- Em 2D, B10 + C21 também dá mate. Dois bispos precisam cobrir cores diferentes.
- Em 3D, qualquer par entre T, B e C admite uma montagem. Exemplos mistos são T010 + B100, T010 + C211 e B100 + C210. Um unicórnio com apenas uma dessas peças deixa uma fuga. Com dois unicórnios há exemplos como T010 + U110 + U101.
- Em 4D, um par dessas peças é insuficiente. Exemplos mínimos com três são T0100 + T0211 + B1000, T0100 + T0021 + C2110, T0200 + B1011 + C2111, T0200 + U1000 + U1100 e B1000 + C2111 + U0222. Com apenas bispos e cavalos são necessárias quatro peças, como B1000 + B0100 + C2100 + C2010. Com balões, T0100 + T0110 + L1100 + L1110 é outro exemplo mínimo.
- Um peão pode promover. A escolha depende do plano, das opções de promoção e da posição. As peças opcionais, exceto a amazona da tabela, exigem análise individual.

As montagens por família estão em [mating-material.test.ts](../core/src/tests/mating-material.test.ts). Os exemplos mistos são uma seleção. O motor conserva a partida em casos inconclusivos.

## Como verificar os limites

Em cada eixo escolha um passo que caiba no tabuleiro a partir do rei defensor. O rei e as casas vizinhas assim escolhidas formam um cubo de lado dois. Para evitar contato entre os reis, o atacante precisa estar a pelo menos dois passos em algum eixo. A face do cubo que contém o defensor e é perpendicular a esse eixo fica inteiramente fora do alcance do rei atacante. As outras peças precisam cobrir toda essa face, inclusive a casa do xeque. Uma peça atacante sobre uma fuga precisa de cobertura, pois pode ser capturada.

A face tem 2, 4 ou 8 casas. Em 2D, a torre cobre até duas casas, o bispo e o cavalo até uma. Em 3D, uma torre, um bispo ou um cavalo cobre até duas casas, e o unicórnio cobre uma. Em 4D, o limite para torre, bispo, cavalo e unicórnio é de até três casas, e para balão é uma. Para o limite das torres, conte também as direções distintas quando a torre está dentro da face. Em 4D, bispos e cavalos atacam uma única cor por posição, portanto cada uma das duas cores da face requer ao menos duas peças entre bispos e cavalos. A paridade da soma das coordenadas define a cor.

Para reproduzir a contagem, fixe a face em X=0 e as demais coordenadas em {0,1}. Enumere origens das peças entre −3 e 4 em cada eixo e conte os alvos distintos com `pieceAttacks` em tabuleiro livre. Isso inclui todos os saltos do cavalo. Para uma deslizante a mais de dois passos da face, as direções até duas casas vizinhas atingíveis têm os mesmos sinais e eixos ativos. Assim os alvos estão na mesma linha, com no máximo duas casas. Para unicórnio 3D e balão 4D o eixo X fixa a distância e há no máximo um alvo.

## Pode haver afogamento em 4D com rei e dama contra rei?

Em um tabuleiro retangular livre, com ao menos duas casas por eixo, o rei isolado não pode ficar afogado nesse final. Se a dama está adjacente, ela dá xeque. Se está mais longe, há pelo menos duas fugas. Isso também implica que o mate nessa situação exige a dama adjacente e protegida.

Para conferir, use a face de oito casas descrita acima. O rei atacante não alcança nenhuma delas. Ponha o defensor na origem e escolha as sete vizinhas com coordenadas em {0,1} e X=0. Calcule os ataques da dama sem bloqueios, inclusive sem o rei defensor na origem, pois ele sairá de lá ao fugir. O rei atacante só poderia reduzir essa cobertura.

O [teste de cobertura](../core/src/tests/mating-material.test.ts) enumera as posições da dama entre −2 e 3 em cada eixo, excluindo a vizinhança imediata do defensor. Ela cobre no máximo cinco das sete fugas. Se alguma coordenada da dama estiver fora desse intervalo, qualquer raio até a face tem pelo menos três passos. Como dois alvos da face diferem por no máximo um em cada eixo, esses raios precisam usar os mesmos eixos e sinais. Nessa única linha cabem no máximo dois alvos da face.

Paredes, outras peças e regras especiais exigem uma nova análise. A possibilidade de capturar uma dama desprotegida e empatar por material também continua relevante.

## Por que o mate em 4D exige chegar à borda?

No mesmo final livre de rei e dama contra rei, o defensor no interior dispõe de 80 casas vizinhas antes de descontar ataques. Já vimos que só uma dama adjacente e protegida pode dar mate. Para cada uma das 80 posições possíveis da dama, o [teste de fugas](../core/src/tests/mating-material.test.ts) coloca o rei atacante em cada casa de apoio que não encosta no defensor. O gerador de lances encontra pelo menos uma fuga em todas essas combinações.

Um tabuleiro de lado seis basta para esse teste. As posições dos três envolvidos ficam a no máximo dois passos do defensor. Se alguma casa de apoio não existir em outro tabuleiro, ela também não poderá produzir um mate novo. Por isso, é preciso alcançar uma borda, embora uma única coordenada na borda possa bastar.

Se a primeira resposta a uma preparação deixa o rei a dois ou mais passos de todas as bordas, resta só mais uma jogada do defensor antes do terceiro ataque. O bot pode descartar essa preparação da prova de mate em três e continuar considerando o lance na busca normal.

## Aplicação às partidas

- Em último rei, dois jogadores com apenas seus reis empatam. Contra rei isolado também há empate automático quando a cobertura é insuficiente. Bispos todos na mesma cor, inclusive dos dois lados, também deixam casas de fuga.
- Paredes, peças inertes e peças do defensor podem ocupar fugas. A regra contra rei isolado exige tabuleiro livre. Se houver mais jogadores ou times, os aliados podem cobrir outras casas, e o rei exposto pode ser capturado antes do próprio turno. O empate automático por material nesse caso exige somente reis ativos e nenhum deles em xeque.
- No Pato vence a captura do último rei rival ou o afogamento previsto pela variante. Por pontos, vale a apuração do placar.
- Os níveis 2 a 5 avaliam o material ativo de cada lado, somando os aliados. Adotei três pontos de desvantagem frente ao lado mais forte como limiar para aceitar um empate sem penalidade. Com menos desvantagem, a busca penaliza o empate e a perda dos últimos recursos de mate. O mate tem prioridade. O nível 1 conserva o sorteio de lances.

## O efeito da dimensão e do lado do tabuleiro

A tabela compara rei e uma peça contra rei isolado em tabuleiros livres, com o ataque na vez. A porcentagem considera disposições legais equiprováveis. O número entre parênteses é a maior distância até o mate, em jogadas do atacante, entre as vitórias forçadas. A defesa escolhe a continuação mais longa. Se o defensor tiver a vez, pode haver captura imediata da peça ou afogamento, mesmo nas famílias com 100% de vitórias para o ataque na vez.

| Tabuleiro | Dama | Amazona | Torre |
| --- | ---: | ---: | ---: |
| 8² | 100% (10) | 100% (4) | 100% (16) |
| 4³ | 100% (4) | — | — |
| 5³ | 100% (8) | — | — |
| 6³ | 100% (12) | — | — |
| 7³ | 100% (20) | — | — |
| 8³ | 0,9983% (9) | 100% (15) | 0% |
| 4⁴ | 100% (4) | 100% (4) | — |
| 5⁴ | 100% (8) | 100% (7) | — |
| 6⁴ | 100% (14) | 100% (12) | — |
| 7⁴ | 0,3532% (5) | 0,5589% (8) | — |
| 8⁴ | 0,0942% (4) | 0,1416% (7) | 0% |

O traço indica uma combinação sem medição nesta série. A queda abrupta da porcentagem explica por que o máximo de ataques também pode cair quando o tabuleiro cresce. Muitas posições antes vencíveis deixam de permitir mate forçado. A amazona pode iniciar sequências de mate com o rei defensor no interior em 4D.

O Mestre carrega sob demanda as cinco tabelas de vitórias parciais (dama em 8³ e dama ou amazona em 7⁴ e 8⁴). As outras combinações foram analisadas para comparação. Para reproduzir uma contagem sem salvar uma tabela, altere DIM e SIDE e escolha uma das opções de compilação `-DQUEEN`, `-DAMAZON` ou `-DROOK`. O gerador aceita dimensões de 2 a 4 com lados iguais de 3 a 8.

```sh
mkdir -p .agents
g++ -O3 -std=c++17 -DDIM=4 -DSIDE=6 -DQUEEN bots/finais-exatos.cpp -o .agents/contagem
.agents/contagem --resumo
```

## Mate forçado de rei e dama contra rei no 8⁴ livre

**Se o rei isolado está no interior, ele sempre pode evitar o mate com defesa perfeita.** Levar o rei até uma face é necessário. Mesmo na face ainda é preciso controlar as fugas. Com o lado da dama na vez, o cálculo encontrou mate forçado em 61.472.016 das 65.285.140.144 disposições legais (0,09416%). A contagem inclui todas as orientações, casas distintas, reis separados e defensor fora de xeque antes do ataque. Ela dá o mesmo peso a cada disposição, independentemente de sua frequência em partidas.

Esse resultado vale apenas no duelo por último rei em 8×8×8×8 sem obstáculos, Pato ou outras peças, desconsiderando o relógio. A ausência de mate forçado permite continuar esperando um erro. A partida permanece aberta pelas regras de material.

### Como foi calculado

O [gerador](../bots/finais-exatos.cpp) começa com os mates já no tabuleiro e volta um lance de cada vez. Na vez do atacante basta existir um lance legal para uma posição vencedora. Na vez do defensor todas as fugas legais precisam devolver uma vitória já comprovada ao adversário. Capturar a dama dá empate. Cada camada usa apenas resultados das anteriores. Quando uma camada inteira deixa de acrescentar vitórias, toda posição restante permite que a defesa continue evitando o mate ou capture a dama.

Reflexões e permutações levam o rei defensor a 35 casas representativas. A mesma transformação é aplicada ao rei atacante e à dama. O cálculo resolve empates entre eixos equivalentes ao gravar a tabela. Cada chave identifica a posição **depois** do ataque e guarda quantas jogadas do atacante ainda serão necessárias contra a defesa mais longa.

| Ataques adicionais | Posições distintas após as simetrias |
| ---: | ---: |
| 0, mate consumado | 560 |
| 1 | 1.647 |
| 2 | 3.050 |
| 3 | 598 |
| 4 ou mais | 0 |

Todas as 5.855 entradas têm o defensor em uma face. Com o atacante na vez, portanto, toda vitória forçada pode ser concluída em até quatro jogadas dele. O nível 5 consulta a tabela para escolher o mate mais curto. Se não houver sequência garantida, continua com a busca usual. Na defesa, captura a dama quando possível, procura uma saída segura e, se todas perderem, tenta adiar o mate. O prazo disponível ainda pode interromper a verificação das fugas.

Por exemplo, com rei atacante em (0,0,3,2), dama em (1,1,2,2) e defensor em (0,0,0,1), somente (1,1,1,0) evita o mate. As outras doze respostas permitem mate em dois ataques.

### Reprodução e controles

Na raiz do projeto, com compilador C++17 e dependências Node instaladas, execute os comandos abaixo. O modo completo examina todas as casas da peça de apoio mesmo quando uma fuga obriga a peça a cobri-la. Os dois modos geraram o mesmo arquivo. O verificador TypeScript confirmou o mate ou a distância de cada entrada com as 75.029 respostas legais do motor. Ele aceita também arquivos JSONL da série `cubo8` para localizar oportunidades de mate nas partidas gravadas.

```sh
mkdir -p .agents
bash bots/gerar-finais.sh > .agents/rapido.ts
bash bots/gerar-finais.sh --completo > .agents/completo.ts
cmp .agents/rapido.ts .agents/completo.ts
cmp .agents/rapido.ts core/src/endgame-data.ts
node --import tsx bots/conferir-finais.ts
```

A [série de problemas](../bots/provas8.json) contém 20 exemplos de cada distância. Foram obtidos voltando um lance a partir de posições vencedoras e confirmando a distância mínima. Contra o defensor da v1.1.0 com 7.000 nós, o ataque por contato com orçamento de 950 nós obteve os seguintes resultados dentro da distância de cada problema. A consulta direta à tabela dispensa expansão da busca.

| Mate em | Antes da tabela | Antes com a rede v2 | Com a tabela |
| --- | ---: | ---: | ---: |
| 2 | 20/20 | 20/20 | 20/20 |
| 3 | 7/20 | 9/20 | 20/20 |
| 4 | 1/20 | 1/20 | 20/20 |

```sh
mkdir -p .agents/ref-v110 .agents/ref-v2
git archive v1.1.0 core/src | tar -x -C .agents/ref-v110 --strip-components=2
git archive 0f4b976 core/src | tar -x -C .agents/ref-v2 --strip-components=2
node --import tsx bots/mate-4d.ts --serie provas8 --partidas 60 --config contato --nos 950 --defesa 7000 --referencia .agents/ref-v110/bots.ts
```

Para o controle anterior, acrescente `--ataque .agents/ref-v2/bots.ts`. Para testar a rede nesse controle, acrescente também `--modelo bots/modelos/kqk8-v2.json`. A série mede conversão de vitórias conhecidas. Nos 12 pares de partidas comuns contra a mesma defesa (11901–11912), o motor confirmou zero oportunidades de mate forçado em 384 turnos de ataque de cada versão, com ou sem a [rede v2](treino-4d.md).

## Quando vale a pena trocar a segunda peça?

O Mestre consulta as cinco tabelas durante a busca assim que uma captura reduz o duelo a dois reis e uma dama ou amazona. Uma vitória garantida recebe o valor de mate conforme a distância. Se o rei isolado puder capturar a última peça, o bot considera o empate por material. Quando há defesa mas ainda se pode explorar um erro, o bot atribui metade do valor da dama ou amazona ao final. Essa fração é uma preferência experimental, sem efeito na pontuação ou no encerramento da partida.

Se ainda há duas peças de ataque e um rei isolado, o Mestre verifica as capturas legais do rei mesmo quando o orçamento só permite analisar a primeira camada. O bot tenta aproximar o rei atacante, ocupar as saídas centrais e dar xeques de contato protegidos. Essa preferência diminui de peso nas camadas mais profundas. O rei em desvantagem também usa a tabela para decidir se aceita uma peça oferecida.

Exemplo em 8⁴ com o defensor na vez. O rei atacante está em (1,1,2,3), a dama em (0,3,3,6), uma torre em (0,0,0,0) e o rei defensor em (1,0,0,0). O defensor pode tomar a torre para sair do xeque, mas isso entrega mate em quatro. O Mestre escolhe outra saída.

### Medição das trocas

A bancada compara o ataque atual ao commit `5ffac68`, que já conhece as cinco tabelas no início da vez. Ambos enfrentam o mesmo defensor atual com 950 nós por lado, desempate fixo e sem limite de tempo. Cada linha JSONL guarda as peças iniciais, as decisões e, quando há continuação, os lances e o resultado.

- Na série `vitorias`, um cavalo adversário ocupa a casa de destino do ataque vencedor de cada um dos 60 problemas do 8⁴. Ao capturá-lo, o atacante entra em uma posição de mate comprovado. O teste permite até sete meios-lances.
- Na série `trocas`, o atacante tem uma dama ou amazona e uma torre ou cavalo. Há uma captura disponível com a segunda peça que permite ao rei adversário recapturar e alcançar uma posição sem mate garantido. O bot pode escolher outro lance. As cinco famílias de tabuleiros e peças são intercaladas. `semMateForcado` registra que a simplificação ocorreu ou ficou imediatamente disponível ao defensor. `aberto` indica que o teste inicial não resolveu a posição.
- O ajuste usou as sementes 1–80. Dar à peça restante o valor de apenas um peão levou o bot a recusar trocas até contra damas perigosas. Houve 11 empates e uma derrota em 80 partidas de até 24 meios-lances. A segunda série usa as sementes 1001–1160 para medir a configuração escolhida. O limite de meios-lances deixa o resultado em aberto.

```sh
mkdir -p .agents/ref-trocas
git archive 5ffac68 core/src | tar -x -C .agents/ref-trocas --strip-components=2
node --import tsx bots/trocas.ts --referencia .agents/ref-trocas/bots.ts --serie vitorias --partidas 60 --plies 7
node --import tsx bots/trocas.ts --referencia .agents/ref-trocas/bots.ts --serie trocas --seed 1001 --partidas 160 --plies 24
```

### Resultados com 950 nós

Nos 60 problemas de captura vencedora, o Mestre anterior entrou diretamente no final forçado em 25 e deu 30 mates dentro do limite de sete meios-lances. O novo entrou no final forçado e deu mate nos 60. Nos 80 exemplos de ajuste, a primeira decisão permitiu a simplificação sem mate garantido em 48 casos antes e em 15 depois.

Nos 160 pares de validação, a tabela abaixo conta os casos de simplificação sem mate garantido após a primeira decisão e os mates efetivamente obtidos pelo ataque até o 24º meio-lance. Cada linha contém 32 posições.

| Peça principal | Simplificações antes | Depois | Mates antes | Depois |
| --- | ---: | ---: | ---: | ---: |
| Dama em 8³ | 15 | 5 | 1 | 1 |
| Dama em 7⁴ | 16 | 6 | 1 | 2 |
| Amazona em 7⁴ | 28 | 7 | 0 | 6 |
| Dama em 8⁴ | 15 | 9 | 0 | 0 |
| Amazona em 8⁴ | 29 | 10 | 0 | 4 |
| **Total** | **103** | **37** | **2** | **13** |

Os dois mates anteriores foram preservados. O controle teve um empate e 157 partidas abertas. A nova versão ficou com 147 abertas e nenhum empate. As 37 simplificações restantes ocorreram contra uma dama adversária. Dez dos onze mates adicionais vieram de posições com amazona. A amostra foi construída para testar trocas específicas e não estima o desempenho geral em partidas completas. Em particular, a série da dama em 8⁴ ainda não demonstra melhora na conversão.
