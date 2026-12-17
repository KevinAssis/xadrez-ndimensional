# Estratégias do xadrez clássico nos tabuleiros de 2 a 4 dimensões

A ideia que se conserva entre dimensões é a relação entre as peças. Para saber se um peão consegue expulsar uma peça, o bot consulta o eixo e o sentido de promoção do dono do peão. A orientação da tela é irrelevante. Os pesos, os limites e as extensões para equipes são hipóteses deste projeto.

## Do clássico para o jogo

| Conceito e referência | Como o bot o interpreta |
|---|---|
| [Posto avançado](https://www.chess.com/terms/outpost-chess) | Procura uma casa avançada para uma peça, com cobertura de um peão do time e sem expulsão previsível por peões rivais. Descarta uma chegada sob ataque imediato. |
| [Ruptura de peões](https://www.chess.com/terms/pawn-break-chess) | Procura um avanço que ataque um peão que sustenta outro ou obstrui o caminho de um aliado. Também considera a captura desse bloqueador. Sob ameaça imediata, exige apoio de outro peão. |
| [Peão passado](https://www.chess.com/terms/passed-pawn) e [proteção por outro peão](https://www.chess.com/terms/protected-passed-pawn-chess) | Examina o caminho de promoção de cada peão do time a até seis casas do plano. Valoriza avanços apoiados, cobertura da próxima casa e a retirada de uma peça do caminho. |
| [Projeções dos peões na programação de xadrez](https://chessprogramming.org/Pawn_Spans) | Calcula se um peão rival, depois de avanços retos, poderia ocupar ou atacar uma casa do caminho. A captura admite deslocamento em vários eixos laterais ao mesmo tempo. |

### Exemplo de uma fraqueza territorial

Em 4D, um cavalo quer chegar a `(3,3,1,1)`. O peão amigo em `(2,2,0,0)` avança no primeiro eixo e protege essa casa. O peão adversário em `(4,6,2,2)` avança no segundo eixo em direção a zero. Quando chegar a `(4,4,2,2)`, poderá atacar o cavalo. Uma parede em `(4,5,2,2)` impede esse plano e muda a avaliação do posto.

A projeção admite que peças móveis saiam do caminho. Examina paredes nos primeiros oito passos do possível agressor. Ignora desvios por capturas futuras e o tempo exato da corrida. Serve para escolher candidatos a investigar. A busca de lances legais continua responsável pelas consequências táticas.

### Equipes

A opção `parceria` identifica peças de outro integrante que estão sob ataque de um rival cuja vez chega antes da vez do dono da peça. Dá preferência a eliminar o ataque, bloquear a linha ou acrescentar defesa. Uma ameaça geométrica pode vir de uma peça cravada. O cálculo de cobertura não garante que a captura seja legal. Com um rei aliado em xeque, o bot suspende as preferências estruturais.

## Como comparar

As opções de estrutura ficam na bancada do nível 5 por último rei, sem Pato. `postos`, `ruptura` e `apoio` isolam os três critérios. `completa` reúne os três. `parceria` avalia separadamente a defesa dos aliados pela ordem de turno. Os cenários `3d-cadeias` e `4d-cadeias` colocam 24 peças em duas duplas, com peões que podem defender os de outro jogador. Cada abertura é jogada dos dois lados.

```sh
npm run bot:duelo -- --caso 4d-cadeias --rival 5 --estrutura parceria --nodes 950 --seed 5601 --pairs 4 --plies 120 --trace
```

## Como o bot confirma mate

Em duelos 4D de rei e dama contra rei em tabuleiro livre por último rei, o nível 5 tenta confirmar mate em até três lances. Após avaliar a primeira resposta adversária, examina até quatro preparações que restringem as fugas. Para cada defesa legal, precisa encontrar mate imediato ou um novo lance com mate confirmado contra todas as respostas seguintes. O procedimento é seletivo na escolha dos ataques. Pode deixar de encontrar uma vitória. Uma tentativa interrompida pelo orçamento não vale como prova.

O [teste de regressão](../core/src/tests/bots.test.ts) joga todas as respostas de uma posição em 4×4×4×4. O módulo de [estrutura de peões](../core/src/pawn-structure.ts) tem [exemplos verificáveis](../core/src/tests/pawn-structure.test.ts) de paredes, eixos de promoção diferentes, rupturas e coordenação de aliados.

### Como o rei prepara o cerco em 4D

Em tabuleiro 6×6×6×6, no duelo de rei e dama contra rei, o nível 5 projeta o defensor em cada face possível. A dama pode dar mate uma casa para dentro, protegida pelo próprio rei duas casas para dentro. Para escolher a face, o bot considera a distância do defensor até ela, o alinhamento do rei atacante e as últimas posições do defensor. Basta uma face para esse padrão de mate.

A partir da segunda profundidade completa, o bot favorece o avanço do rei distante. Quando os reis ficam a menos de quatro passos, a preferência cede à busca tática. Se o defensor deixa de perder terreno por várias respostas, o bot reavalia a direção e dá mais peso a xeques com proteção. A distância até as bordas é uma aproximação do espaço disponível. Uma jogada sem fuga só serve se der xeque. O motor confirma o resultado e distingue afogamento de mate.

Em 8×8×8×8 com limite de 950 nós, o nível 5 usa a preferência por contato descrita abaixo. Nos demais casos, permanece a busca com confirmação de mate em até três lances. Na bancada, `bots/mate-4d.ts --config apoio` usa esse comportamento. A opção `cerco` mantém a preferência perto do alvo. A opção `territorio` também conta as casas distintas alcançáveis em até dois passos do defensor quando ele persiste no interior. Essa projeção mantém o ataque parado e não prova vitória. Use `--plies 160` para estender o limite padrão de 64 meios-lances.

### Cerco em retângulos e tabuleiros com paredes

No duelo por último rei sem Pato nem peças inertes, o Mestre avalia o espaço que o rei isolado pode alcançar depois de cada ataque. O atacante precisa de rei e dama ou amazona, com até uma peça de apoio. O plano também considera capturas que deixam o rei adversário sozinho. O caso de rei e dama contra rei em 4D livre conserva a busca específica de mate em três. As [tabelas exatas](mates-minimos.md) continuam restritas às configurações livres que foram resolvidas.

Cada resposta legal do defensor leva a uma casa com um certo número de vizinhas dentro do tabuleiro e sem paredes. O bot combina essa medida com a distância às bordas, normalizada pelo comprimento de cada eixo. Dá mais peso à fuga que abre mais espaço, procura aproximar o próprio rei e a peça de apoio e confere as capturas que o defensor pode fazer. Só a geometria é reaproveitada entre candidatos. O motor recalcula a legalidade em cada posição.

O Mestre tenta provar mate em dois em até quatro ataques com poucas saídas. Gasta no máximo 120 nós ou um sexto do orçamento, o que for menor. Para cada resposta legal, inclusive capturas, precisa encontrar um lance que o motor confirme como xeque-mate. A [regressão 3D](../core/src/tests/cerco.test.ts) mostra como remover uma parede abre uma terceira fuga que sobrevive a todos os ataques imediatos. A regressão 4D verifica as 17 respostas do rei em 6×5×4×3.

### Testes com os modelos oficiais

A bancada lê o [catálogo do servidor](../server/src/template-catalog.ts). Para jogar com os exércitos, times, paredes e planos de promoção da revisão instalada, use o primeiro comando. Para escolher uma formação, acrescente o ID como no segundo exemplo. Os bots jogam no nível Mestre desde a abertura, por último rei.

```sh
npm run bot:simular -- --modelos --rounds 1 --nodes 120 --plies 24
npm run bot:simular -- --modelos --case modelo-padrao-4d-faces-24 --rounds 1 --nodes 120 --plies 24 --trace
```

Com 120 nós por decisão, os 32 modelos da revisão 2 completaram 24 meios-lances cada. O motor aceitou 768 lances das 228 vagas, incluindo 262 capturas e 101 promoções. Em cada um dos dois modelos 4D para 24 jogadores, houve 22 promoções na primeira rodada. Essa amostra curta serve para testar as aberturas e a integração com as regras.

A bancada de finais usa apenas as dimensões e as paredes de cada geometria distinta. Sorteia posições legais de duelo com rei e dama contra rei, alternando torre e cavalo de apoio. Cada par tem o mesmo início e o mesmo defensor da versão `c6bdb7b`. Contamos mates em até 20 meios-lances, com 950 nós por decisão e sem limite de relógio. Ao esgotar os lances, a partida fica em aberto.

| Série | Sementes | Pares | Mates anteriores | Mates atuais |
|---|---|---:|---:|---:|
| Ajuste | 1–80 | 80 | 27 | 45 |
| Outros tamanhos e posições, `--novos` | 1001–1080 | 80 | 25 | 47 |
| Só rei e dama, `--sem-apoio` | 2001–2080 | 80 | 29 | 37 |
| Paredes nos outros grupos, `--inverter-paredes` | 3001–3040 | 40 | 9 | 19 |
| 17 geometrias oficiais da revisão 2, `--modelos` | 4081–4148 | 68 | 12 | 32 |

Nos modelos, os 12 mates anteriores foram preservados. Dos 20 adicionais, 17 ocorreram em tabuleiros com paredes. Restaram 36 finais abertos. Na série `--novos`, a semente 1002 em 9×6 com cavalo passou de mate em 17 meios-lances a uma repetição ainda sem desfecho aos 80. No 8⁴ com paredes da série invertida, ambas as versões deixaram os oito casos em aberto. A comparação mede conversão contra um defensor fixo. Não estima Elo nem força em partidas de equipes.

Para reproduzir os pares do catálogo e medir o tempo da primeira decisão no modelo de 24 jogadores, execute na raiz do repositório

```sh
mkdir -p .agents/ref-cerco
git archive c6bdb7b core/src | tar -x -C .agents/ref-cerco --strip-components=2
node --import tsx bots/cerco.ts --referencia .agents/ref-cerco/bots.ts --modelos --seed 4081 --partidas 68 --controle
node --import tsx bots/cerco.ts --referencia .agents/ref-cerco/bots.ts --modelos --seed 4081 --partidas 68
npm run bot:medir -- --referencia .agents/ref-cerco/bots.ts --modelo modelo-padrao-4d-faces-24 --nos 120 --rodadas 4
```

### Repetições no cerco

O Mestre compara a ocupação das casas e o jogador da vez nos últimos 48 meios-lances dos finais de duelo com dama ou amazona. Ao reconstruir a sequência de casas, para em capturas, lances de peão, roques e remoções. Se o bot retorna à mesma posição, ou se o ataque já levou duas vezes à mesma ocupação, a busca reduz a preferência por esse ataque. Um mate confirmado tem prioridade. O histórico orienta a decisão do bot e as regras de empate continuam a cargo do motor.

No retângulo 9×6 com paredes, o final da semente 1002 saiu de um ciclo de 22 meios-lances e terminou em mate no 59º. Em 16 finais desse formato, com 950 nós e até 80 meios-lances, a contagem passou de 14 a 15 mates contra a mesma defesa de `ba482a6`.

```sh
mkdir -p .agents/ref-ciclos
git archive ba482a6 core/src | tar -x -C .agents/ref-ciclos --strip-components=2
node --import tsx bots/cerco.ts --referencia .agents/ref-ciclos/bots.ts --seed 1002 --partidas 1 --novos --plies 80 --controle
node --import tsx bots/cerco.ts --referencia .agents/ref-ciclos/bots.ts --seed 1002 --partidas 1 --novos --plies 80
```

### Promoção do próximo adversário

Em partidas por último rei com três ou mais jogadores, a primeira camada da busca do Mestre estima quanto o próximo adversário pode ganhar com uma promoção. As respostas vêm do gerador legal. O cálculo leva em conta o passo duplo disponível, paredes, o plano de promoção, a peça permitida mais valiosa e capturas. Uma casa de promoção coberta pelo bot recebe um desconto na ameaça. Com orçamento para completar a segunda camada, o Mestre avalia os lances do adversário diretamente.

Nas aberturas dos modelos oficiais, testamos 299 posições em que o próximo rival tinha um peão a até duas casas da promoção. Com 120 nós, o Mestre mudou 39 decisões. Ao responder com a versão de referência a 240 nós, o próximo rival promoveu em 36 dessas posições antes e em 18 depois. Após a resposta, o saldo material do jogador na vez melhorou em 17, piorou em dez e ficou igual em 12. Essa sondagem cobre a decisão e a resposta imediata.

A bancada pareada aceita modelos oficiais de duelo e de dois times. O ID funciona como cenário e o modo `--controle` usa a referência dos dois lados.

```sh
npm run bot:duelo -- --caso modelo-padrao-4d-campos-4 --referencia .agents/ref-ciclos/bots.ts --rival 5 --nodes 120 --plies 64 --pairs 2 --seed 5021
```

## Estilos nos níveis 4 e 5

Em partidas por último rei sem Pato, escolha o **Estilo** ao adicionar o bot ou ajuste-o no painel de jogadores. O nível define a busca. Tempo e limite de nós controlam os recursos. A troca de estilo durante a vez do bot cancela o cálculo pendente.

| Estilo | Preferências |
|---|---|
| Equilibrado | Conserva as prioridades do nível, inclusive em jogos antigos. |
| Agressivo | Xeques diretos, capturas e rupturas de peões. |
| Defensivo | Retirada e defesa de peças atacadas, roque e proteção de peões. |
| Posicional | Mobilidade, controle do centro e postos defendidos por peões. |
| Cooperativo | Proteção de peões em avanço e, nas equipes, defesa de aliados ameaçados antes da vez deles. |

O estilo altera a ordem e a avaliação das alternativas no primeiro lance. O ajuste fica entre −0,35 e +0,35. Ele é suspenso com um rei aliado em xeque, com até três peças ativas ou com mais de 64. As estimativas de Elo da interface valem apenas para o nível 4 equilibrado no clássico. Os demais estilos não têm calibração de força.

O cliente de terminal aceita `--nivel 5 --estilo defensivo`. Para jogar com as cores alternadas contra o equilibrado, use por exemplo

```sh
npm run bot:duelo -- --caso 4d-cadeias --rival 5 --estilo cooperativo --nodes 120 --pairs 4 --seed 9101 --plies 100 --trace
```

### Comparar formas de conduzir o rei em 8⁴

A bancada de finais 4D compara os seguintes critérios a partir da segunda profundidade completa, quando o bot já avaliou pelo menos uma resposta do defensor.

| Opção de `--config` | Preferência na avaliação |
|---|---|
| `passo` | Aproximar o rei quando os reis estão a pelo menos quatro passos. |
| `contato` | Aproximar o rei em vários eixos e dar xeque com a dama adjacente protegida. |
| `eixo` | Valorizar em especial o xeque adjacente em um único eixo. |
| `barreira` | Reduzir as fugas imediatas, mantendo algum peso para a aproximação e o xeque. |
| `rede` | Aumentar a fração de respostas que permitem dar mate no lance seguinte. |

Na série de validação com 80 posições novas em 8⁴ e 950 nós por lado, o modo `contato` reduziu de dez para duas as partidas com mais de 25 meios-lances. A mediana da diferença entre partidas pareadas foi zero. As partidas interrompidas aos 64 meios-lances contam como 64. O resultado mede a duração contra o defensor da v1.1.0 e não estabelece uma diferença de Elo.

A opção `rede` estima oportunidades pela geometria. Para declarar mate forçado, o motor ainda precisa verificar todas as respostas. A [distância do rei à borda](mates-minimos.md) permite descartar tentativas impossíveis antes dessa verificação.

Para repetir uma série, passe o caminho de uma cópia local de `core/src/bots.ts` e seus módulos da versão de referência. O defensor usa essa versão em todas as partidas. Rode também com `--config atual` para ter a referência nos dois lados.

```sh
node --import tsx bots/mate-4d.ts --referencia /caminho/da/referencia/bots.ts --config contato --serie cubo8 --seed 11501 --partidas 80 --nos 950
```

## Memória entre turnos

Em **Configurações → Interface**, marque **Reaproveitar análises dos bots** para os níveis 4 e 5, exceto Pato. A opção começa desligada. Cada aba mantém em RAM as quatro vagas calculadas mais recentemente. Cada vaga retém até 4.096 posições, com limite adicional de dois milhões de caracteres nas chaves. Fechar a aba, sair da conta ou cancelar um cálculo em andamento pode liberar a memória. O cliente de terminal aceita `--memoria`.

O bot gera os lances legais novamente. Em um duelo com busca tática completa por último rei, o motor pode recuperar a avaliação de uma subárvore já calculada na mesma profundidade. Os limites inferior e superior só permitem o corte quando bastam para a janela de busca atual. Valores de mate dependem da distância à raiz e ficam fora dessa reutilização. A raiz recebe novamente as preferências de estilo e histórico. Em equipes, com vários adversários ou por pontos, o bot reaproveita apenas a ordem sugerida para os lances.

Execute `node --import tsx bots/medir-memoria.ts` para comparar a busca com e sem memória nas mesmas posições do clássico. Os dois lados usam 7.000 nós e desempate determinístico. O número de nós por profundidade indica se a busca economizou trabalho antes de aprofundar. O tempo total pode continuar semelhante quando o bot reaplica o orçamento restante.

## Pensar durante o turno adversário

O [modo contínuo](servicos-bots.md) divide os processos entre os bots, inclusive durante a vez de outros bots. O serviço da conta funciona no navegador, PC, Termux e app Android.

### Modo de curta duração

Em **Configurações → Interface**, habilite **Reaproveitar análises dos bots** e depois **Antecipar respostas dos adversários**. Mantenha a duração em **1,5 s após jogar**. Após um bot de nível 4 ou 5 desta aba jogar e passar a vez para uma pessoa, a aba visível tenta prever a sequência até o retorno da vaga. Usa um Web Worker ou dois se houver pelo menos quatro processadores lógicos informados pelo navegador. Cada um recebe até 1,5 s de cálculo e respeita o limite de nós da vaga na busca do bot. Ocultar a aba, desconectar ou atender outra tarefa interrompe a antecipação. As opções começam desligadas.

O cliente para PC pode acompanhar uma vaga comum da conta, inclusive enquanto a página está fechada. Configure a autenticação pelo ambiente e troque a URL, o identificador e a vaga pelos da partida.

```sh
npm run bot -- --url http://127.0.0.1:4650 --jogo ID --vaga 1 --nivel 5 --antecipar-ms 2500 --threads 3
```

O tempo por hipótese vai de 100 a 60.000 ms. O cliente cria de um a oito workers de CPU, um por hipótese. A antecipação ativa a memória e o cliente renova as previsões quando a posição muda. Ele guarda até duas rodadas de previsões completas. Cada worker considera uma alternativa para o primeiro lance, simula os turnos seguintes com o perfil tático e analisa a possível posição da sua vaga. O custo cresce com o número de hipóteses. Uma resposta rápida pode chegar antes de qualquer cálculo terminar.

A previsão precisa coincidir com a posição recebida do servidor, incluindo turno, direitos especiais, regras, pontuação e jogadores ativos. A busca normal continua responsável por decidir o lance. Só o cliente principal pode enviá-lo, com a verificação de turno. Os workers de antecipação recebem dados do jogo sem credenciais. O cliente de PC não ocupa uma vaga automática reservada ao navegador.

## Experimento de GPU para finais 4D

`npm run bot:gpu` requer g++ com C++17, cabeçalhos OpenCL e uma GPU com OpenCL 1.2 na primeira plataforma. O programa usa a primeira GPU dessa plataforma, compila em diretório temporário e dispensa conexão ao servidor. É uma bancada de medição independente das partidas.

Em 8⁴, para cada lance legal de rei ou dama contra rei isolado, conte quantas das 80 casas vizinhas são fugas legais, incluindo a captura da dama sem proteção. A versão de uma thread de CPU e a de GPU compartilham a função em `bots/gpu/fugas.cl`. Cada uma precisa coincidir com o gerador de lances do jogo em 16.384 posições. São três aquecimentos e 21 medições por lote. O tempo da GPU inclui o envio das posições e a leitura de volta. Geração das posições, inicialização e compilação ficam fora da medida.

No Ryzen 5 8500G com Radeon RX 9060 XT, as medianas de três execuções ficaram em torno de 58 µs para CPU e 59 µs para GPU com 128 posições. Para 16.384 posições, foram 7,18 ms e 0,16 ms. A diferença vale só para contar fugas em lote. A busca também gera lances, avalia posições e descarta alternativas dependendo dos resultados anteriores. Para avaliar uma integração com partidas, será preciso medir o tempo da decisão completa e a qualidade dos lances.
