# Avaliador experimental em 8⁴

O simulador treina uma rede de valor para o duelo de rei e dama contra rei isolado em tabuleiro livre de lado oito, por último rei, sem Pato. A rede estima a frequência de mate nos próximos seis ataques (quatro na v1) após um lance que ainda deixa defesa, contra a política de simulação. O gerador de lances do jogo e a busca do nível 5 continuam responsáveis pela decisão final.

## Reproduzir no PC

Na raiz do projeto, com Node, dependências instaladas, hipcc e PyTorch para ROCm, rode o piloto na primeira placa AMD. A pasta de saída guarda o melhor modelo de validação em JSON, o estado de treino para retomada, um lote de auditoria e as métricas do teste final. Use uma pasta diferente para começar outro experimento.

```sh
python3 bots/gpu/treinar.py --segundos 90 --saida .agents/treino-4d
```

A versão padrão é a v2. Para reproduzir ou retomar o piloto anterior, informe `--versao v1`. Use `--avaliar` para executar apenas a auditoria e os testes com o arquivo `valor.json` da pasta escolhida. Não misture versões na mesma pasta.

O comando a seguir acrescenta até cerca de oito horas de cálculo. A duração conta a partir do início do treino, com verificações a cada 32 lotes. O processo grava um ponto de retomada a cada dez segundos aproximadamente. Uma interrupção pode perder o trabalho desde o último ponto. Retome apenas estados produzidos localmente pelo mesmo programa.

```sh
python3 bots/gpu/treinar.py --retomar --segundos 28800 --saida .agents/treino-4d
```

Para experimentar no cliente de PC, acrescente `--nivel 5 --modelo .agents/treino-4d/valor.json` aos parâmetros de `npm run bot --`. O modelo acrescenta uma preferência de até 0,70 peão aos ataques na raiz. Para comparar as mesmas posições de partida, execute com e sem `--modelo`.

```sh
mkdir -p .agents/ref-v110
git archive v1.1.0 core/src | tar -x -C .agents/ref-v110 --strip-components=2
node --import tsx bots/mate-4d.ts --serie cubo8 --referencia .agents/ref-v110/bots.ts --config contato --nos 950 --seed 13101 --partidas 16 --modelo .agents/treino-4d/valor.json
```

## O que o simulador mede

Cada thread HIP joga um final curto, com até 16 lances de cada lado. O atacante tenta aproximação, xeques protegidos e reposicionamento da dama. A v2 também premia o apoio do rei nas bordas. Os defensores consideram todas as fugas legais. A rede compartilha duas camadas ocultas de 64 e 32 neurônios e estima uma probabilidade por perfil. Cada exemplo treina apenas a saída de seu defensor.

1. Favorece o centro com alta aleatoriedade, como no piloto.
2. Escolhe o centro com desempate aleatório.
3. Evita o mate imediato e prefere o centro e a distância ao rei atacante.
4. Evita o mate imediato e valoriza também a distância às duas faces mais próximas.

No cliente, as duas últimas saídas têm peso três e as demais peso um. As políticas da GPU são fixas e diferentes do nível 5. Uma partida que atinge o limite só informa que não ocorreu mate dentro da janela observada.

O programa reproduz uma amostra de partidas no motor TypeScript antes de treinar. Se um lance for ilegal ou o resultado divergir, a execução para. Cada lote parte de 16.384 finais e seleciona um momento por partida. As posições já encerradas são descartadas. A v2 também exclui casos em que todas as respostas entregam mate imediato. As 24 distâncias preservam a associação de cada eixo ao ordenar as coordenadas após reflexão. Oito entradas adicionais descrevem as fugas legais, as que evitam mate imediato, a profundidade e a centralidade dessas casas, e o xeque. O teste final confere entradas e saídas da rede em TypeScript contra o cálculo da GPU. Auditoria, validação e teste usam faixas de sementes iniciais reservadas. Ainda podem ocorrer transposições. Há repetição de posições iniciais em treinos longos.

O teste mede a perda logarítmica e a taxa de mates no décimo de posições mais bem classificado. Compare também as partidas contra a mesma defesa antes de adotar um modelo. Mais simulações contra uma política fixa podem reforçar suas limitações.

## Extensão a outras configurações

Uma rede geral precisaria distinguir dimensões, tamanhos, peças e obstáculos, padrões de movimento, planos e opções de promoção, direitos especiais, Pato, equipes, ordem, eliminações, placar e regras. Uma opção é representar cada peça e jogador como um elemento de uma sequência de tamanho variável, com valores por jogador ou equipe. O motor continuaria filtrando lances legais. Cada família de regras precisaria de exemplos e testes de generalização próprios, incluindo tamanhos e combinações não vistos no treino.

## Resultado local do piloto

O modelo em [bots/modelos/kqk8-v1.json](../bots/modelos/kqk8-v1.json) vem do melhor ponto de validação, com 177.733.632 simulações acumuladas. Em 90,18 s de treino com a RX 9060 XT foram simulados 196.608.000 finais curtos. A taxa inclui geração e ajuste da rede. Exclui inicialização, compilação, auditoria e avaliação final. A taxa não se aplica a partidas completas com exércitos ou regras diferentes.

No teste separado houve 911 mates na janela de 130.071 posições. A perda logarítmica foi 0,02847, contra 0,04173 para a frequência constante. No décimo mais bem classificado, 5,34% das posições viraram mate dentro da janela, contra 0,70% no conjunto.

Na série de 80 pares das sementes 13101–13180, com 950 nós, o ataque por contato com e sem a rede deu mate em todas as partidas contra o defensor da v1.1.0. A rede encurtou 11 partidas, alongou 12 e manteve a duração de 57. A média caiu de 19,125 para 18,625 meios-lances, com mediana 19 em ambos. O uso da rede continua opcional. Antes de investir oito horas nessa versão, vale diversificar os defensores e testar sob maior orçamento de defesa.

## Segunda versão e comparação pareada

A [v2](../bots/modelos/kqk8-v2.json) foi selecionada após 149.422.080 simulações de um treino de 165.150.720 finais curtos em 90,19 s na mesma placa. O critério foi a média, entre os quatro perfis, da perda de validação dividida pela perda da frequência constante. A auditoria confirmou 1.501 meios-lances em 78 partidas e 52 comparações entre a GPU e o cliente.

No teste comum, a janela de seis ataques teve apenas 15 e 5 mates nos dois perfis mais cautelosos, em cerca de 261 mil exemplos de cada um. Um segundo teste independente por faixa de sementes concentrou o rei defensor a até uma casa de duas faces, com o rei atacante próximo. A medição ocorreu após o primeiro ataque.

| Defesa nesse teste próximo às faces | Mates na janela | Amostras | Perda constante | Perda da v2 |
| --- | ---: | ---: | ---: | ---: |
| Centro com alta aleatoriedade | 97.253 | 1.036.269 | 0,31135 | 0,24266 |
| Centro | 50.768 | 1.036.516 | 0,19550 | 0,11234 |
| Evita mate | 610 | 1.036.135 | 0,00497 | 0,00272 |
| Evita mate e bordas | 389 | 1.036.422 | 0,00334 | 0,00181 |

Com o atacante por contato e o defensor da v1.1.0, ambos com 950 nós, houve mate nas 160 posições com e sem a rede. A v2 encurtou 20 jogos, alongou 5 e manteve 135. A média caiu de 18,85 para 18,25 meios-lances. Na primeira série (13101–13180) caiu de 19,125 para 18,60 e na segunda (14001–14080) de 18,575 para 17,90. Isso mede rapidez nesses finais. A taxa de vitória permaneceu igual.

Com 950 nós no ataque e 7.000 na defesa (11901–11912), os dois ataques chegaram ao limite de 64 meios-lances sem mate em todas as posições. O modelo continua opcional no PC. Esses resultados ainda não justificam oito horas de treino com as mesmas políticas.
