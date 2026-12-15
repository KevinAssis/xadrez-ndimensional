# Avaliador experimental em 8⁴

O piloto treina uma rede de valor para o duelo de rei e dama contra rei isolado em tabuleiro livre de lado oito, por último rei, sem Pato. A rede estima a frequência de mate nos próximos quatro ataques após um lance que ainda deixa defesa, contra a política de simulação. O gerador de lances do jogo e a busca do nível 5 continuam responsáveis pela decisão final.

## Reproduzir no PC

Na raiz do projeto, com Node, dependências instaladas, hipcc e PyTorch para ROCm, rode o piloto na primeira placa AMD. A pasta de saída guarda o melhor modelo de validação em JSON, o estado de treino para retomada, um lote de auditoria e as métricas do teste final. Use uma pasta diferente para começar outro experimento.

```sh
python3 bots/gpu/treinar.py --segundos 90 --saida .agents/treino-4d
```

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

Cada thread HIP joga um final curto, com até 16 lances de cada lado. O atacante tenta aproximação, xeques protegidos e reposicionamento da dama. A defesa considera todas as fugas legais e favorece o centro com desempate aleatório. As duas políticas são fixas e diferentes do nível 5. Uma partida que atinge o limite só informa que não ocorreu mate dentro da janela observada.

O programa reproduz uma amostra de partidas no motor TypeScript antes de treinar. Se um lance for ilegal ou o resultado divergir, a execução para. Cada lote parte de 16.384 finais e seleciona um momento por partida. As posições já encerradas são descartadas. A entrada tem 24 distâncias ordenadas, invariantes à permutação e reflexão dos eixos. A rede tem duas camadas ocultas de 64 e 32 neurônios. Auditoria, validação e teste usam faixas de sementes iniciais reservadas. Ainda podem ocorrer transposições. Há repetição de posições iniciais em treinos longos.

O teste mede a perda logarítmica e a taxa de mates no décimo de posições mais bem classificado. Compare também as partidas contra a mesma defesa antes de adotar um modelo. Mais simulações contra uma política fixa podem reforçar suas limitações.

## Extensão a outras configurações

Uma rede geral precisaria distinguir dimensões, tamanhos, peças e obstáculos, padrões de movimento, planos e opções de promoção, direitos especiais, Pato, equipes, ordem, eliminações, placar e regras. Uma opção é representar cada peça e jogador como um elemento de uma sequência de tamanho variável, com valores por jogador ou equipe. O motor continuaria filtrando lances legais. Cada família de regras precisaria de exemplos e testes de generalização próprios, incluindo tamanhos e combinações não vistos no treino.

## Resultado local do piloto

O modelo em [bots/modelos/kqk8-v1.json](../bots/modelos/kqk8-v1.json) vem do melhor ponto de validação, com 177.733.632 simulações acumuladas. Em 90,18 s de treino com a RX 9060 XT foram simulados 196.608.000 finais curtos. A taxa inclui geração e ajuste da rede. Exclui inicialização, compilação, auditoria e avaliação final. A taxa não se aplica a partidas completas com exércitos ou regras diferentes.

No teste separado houve 911 mates na janela de 130.071 posições. A perda logarítmica foi 0,02847, contra 0,04173 para a frequência constante. No décimo mais bem classificado, 5,34% das posições viraram mate dentro da janela, contra 0,70% no conjunto.

Na série de 80 pares das sementes 13101–13180, com 950 nós, o ataque por contato com e sem a rede deu mate em todas as partidas contra o defensor da v1.1.0. A rede encurtou 11 partidas, alongou 12 e manteve a duração de 57. A média caiu de 19,125 para 18,625 meios-lances, com mediana 19 em ambos. O uso da rede continua opcional. Antes de investir oito horas nessa versão, vale diversificar os defensores e testar sob maior orçamento de defesa.
