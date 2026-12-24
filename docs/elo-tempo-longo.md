# Estudo piloto de Elo com 1 s, 10 s e 60 s por lance

O estudo compara prazos na mesma amostra de posições do xadrez clássico 8×8. A unidade de comparação é o confronto com as cores trocadas, a partir das mesmas posições pré-fixadas. A amostra foi escolhida antes dos duelos, entre posições de partidas arquivadas da [validação do Nível 5](elo-meta-2000.md). Os dois finais escolhidos têm 13 peças e começaram nos meios-lances 82 e 86, com avaliações iniciais de +34 e −40 centipeões em 300.000 nós do Stockfish 18. Como a primeira série trouxe muitas partidas abertas, os níveis próprios também jogaram duas posições predefinidas de meio-jogo no PC em todos os prazos da comparação contra a referência. Eles começaram nos meios-lances 50 e 56 com 22 e 17 peças e avaliações de +101 e +58 centipeões. Os dois grupos de posições mantêm os mesmos critérios de desfecho.

## Resultados

Dos 92 duelos, 17 tiveram desfecho e 75 ficaram abertos no limite de lances. O painel de configuração do bot mostra o piloto em **Elo no xadrez clássico → 1 s a 60 s · estudo piloto**. As partidas abertas aparecem na contagem de tentativas. Isso importa especialmente nos prazos mais longos, em que várias estimativas ficaram sem desfechos suficientes.

- **Stockfish Lite no PC.** Dos 12 duelos contra a referência UCI 2.400, houve um empate adjudicado a 60 s e 11 partidas abertas. A série de busca em posições fixas confirmou profundidade maior em todos os prazos. Os duelos são insuficientes para estimar a variação de Elo. [PGN](dados/elo-tempo-longo/stockfish-app.pgn) · [JSON](dados/elo-tempo-longo/stockfish-app.json)
- **Antecipação no Nível 5.** A mesma duração por turno foi dada aos dois lados. A memória da previsão foi reaproveitada em 7 de 20 turnos a 10 s e em 10 de 24 a 60 s. A série de 10 s terminou com dois empates adjudicados e duas partidas abertas, o que deu diferença estimada de 0 Elo com faixa de −330 a +330. As quatro partidas de 60 s ficaram abertas. [PGN](dados/elo-tempo-longo/nativos.pgn) · [JSON](dados/elo-tempo-longo/nativos.json)
- **Android de entrada.** O Nível 5 teve duas derrotas adjudicadas a 1 s, um empate e uma partida aberta a 10 s e duas partidas abertas a 60 s. A média de nós por turno foi de 12, 1.353 e 37.277, respectivamente, nesta configuração da WebView com partidas concorrentes. [PGN](dados/elo-tempo-longo/entrada.pgn) · [JSON](dados/elo-tempo-longo/entrada.json)
- **Android intermediário.** O Nível 5 teve uma derrota a 1 s, uma vitória a 10 s e um empate a 60 s, todos adjudicados. Uma partida ficou aberta em cada prazo. Os seis duelos que faltavam após um atraso de comunicação com o árbitro foram retomados com o mesmo perfil de AVD. [PGN](dados/elo-tempo-longo/intermediario.pgn) · [JSON](dados/elo-tempo-longo/intermediario.json)

## Como ler os resultados

- Os níveis 4 e 5 rodam com busca por tempo, estilo Equilibrado, sem limite de nós. O Stockfish medido é o 18 Lite WASM de uma thread incluído no aplicativo, com hash de 16 MB e comando UCI `go movetime`. A bancada enviou `ucinewgame` antes de cada lance do Lite, como faz o aplicativo.
- O Stockfish 18 AVX2 de referência usou uma thread, hash de 16 MB, uma cota de 12.000 nós por lance e força nominal UCI de 2.000 contra os níveis próprios ou 2.400 contra o Lite. Os grupos têm âncoras diferentes. A escala da bancada tem uma calibração própria, com faixa de 90% condicionada à referência escolhida.
- Um segundo Stockfish 18 AVX2, com a força plena e 300.000 nós por posição, arbitrou o piloto. Quatro avaliações exatas seguidas de pelo menos 450 centipeões para o mesmo lado permitiram adjudicar vitória. Oito seguidas dentro de ±20 centipeões permitiram adjudicar empate. Mates e empates pelas regras clássicas foram verificados pelo chess.js. A série parou após 12 meios-lances adicionais e deixou em aberto os demais casos.
- O ajuste usa o placar em cada confronto, com um empate de regularização. O painel exige um desfecho com cada cor para exibir a estimativa pontual e a faixa aproximada de 90%. As faixas tratam partidas como observações independentes e não incluem a incerteza da âncora, a seleção das posições ou a adjudicação. A amostra pequena e a proporção de partidas abertas limitam a comparação.
- Para medir a antecipação, cada lado do Nível 5 teve o mesmo teto no seu próprio turno. O lado com antecipação dedicou uma thread à busca durante o turno real do adversário, alternando até quatro respostas simuladas com o mesmo código de previsão e memória do aplicativo. A busca oficial aproveitou somente a memória da posição que de fato ocorreu. A interface exibe a diferença de Elo contra o mesmo nível sem antecipação e a frequência de reaproveitamento. O agendamento da bancada é simplificado e testa a análise contínua de uma vaga por vez. A antecipação do Stockfish não foi medida.
- A busca no PC rodou em Node 26 no Ryzen 5 8500G com várias partidas simultâneas. Os tempos são de parede. A concorrência influencia quantos nós cabem no prazo. Os resultados por nós e a série anterior até 1 s continuam disponíveis no [relatório geral](elo-classico-2026-12-24.md).

## Como repetir no PC

Use um Stockfish 18 nativo e um launcher UCI da compilação Lite WASM incluída no aplicativo. Para o launcher, copie o JS da pasta `web/public/stockfish/` com extensão `.cjs` para uma pasta temporária, copie o WASM para a mesma pasta e preserve o nome-base nos dois arquivos. Crie um executável que chame `node /caminho/stockfish-18-lite-single.cjs` e encaminhe a entrada e saída padrão.

```bash
dados=docs/dados/elo-tempo-longo
npm run bot:elo -- --stockfish /caminho/stockfish --matriz "$dados/matriz-nativos.json" \
  --livro "$dados/livro.json" --aberturas 2 --referencia 2000 --workers 10 \
  --trecho 12 --adjudicar --json "$dados/nativos.json" --pgn "$dados/nativos.pgn"
npm run bot:elo -- --stockfish /caminho/stockfish --lite /caminho/launcher-lite \
  --matriz "$dados/matriz-stockfish.json" --livro "$dados/livro.json" \
  --aberturas 2 --referencia 2400 --workers 8 --trecho 12 --adjudicar \
  --json "$dados/stockfish-app.json" --pgn "$dados/stockfish-app.pgn"
node --import tsx bots/elo-longo-resumo.ts
```

Para repetir a série de meio-jogo, use `livro-meio.json`, `matriz-nativos-meio.json` e oito workers. Grave como `nativos-meio.json` e `nativos-meio.pgn` para incluí-la no resumo.

`--parcial /caminho/jogos.jsonl` grava cada resultado ao terminar. Os JSONs por série contêm as avaliações do árbitro após cada meio-lance e o relatório alternativo que trata o limite como empate. O [resumo](dados/elo-tempo-longo/resumo.json) lido pela interface usa somente duelos diretos e deixa partidas abertas de fora.

## Android simulado

Os níveis 4 e 5 foram medidos na WebView do Android 15 x86-64 com KVM. Cada configuração usa o primeiro final com as duas cores. O AVD de entrada tem 4 vCPUs, 4 GB de RAM e uma cota agregada de 0,8 núcleo do host. O intermediário tem 6 vCPUs, 8 GB e cota de 1,6 núcleo. São perfis de desempenho simulados. Cada AVD rodou até seis partidas simultâneas, com o árbitro no PC. A inicialização e a concorrência da WebView pesam mais nas buscas curtas. O Stockfish Lite e a antecipação foram medidos no PC.

Depois de iniciar o AVD, aguarde `sys.boot_completed=1`, instale a bancada e use a porta que o script ADB imprimiu. Repita com a outra configuração de AVD e salve a saída como `intermediario.json` e `intermediario.pgn`.

```bash
bash bots/elo-android.sh emulator-5572 9222
npm run bot:elo -- --stockfish /caminho/stockfish --matriz "$dados/matriz-android.json" \
  --android http://127.0.0.1:9222 --livro "$dados/livro.json" --aberturas 1 \
  --referencia 2000 --workers 6 --trecho 12 --adjudicar \
  --json "$dados/entrada.json" --pgn "$dados/entrada.pgn"
```

## Volume de busca do Stockfish Lite

O Lite também analisou quatro posições fixas nos três prazos, usando os dois finais do piloto e dois pontos anteriores das mesmas partidas. Em média, chegou a 18,75, 28,5 e 43,25 meios-lances de profundidade UCI e examinou cerca de 428 mil, 4,61 milhões e 27,14 milhões de nós a 1 s, 10 s e 60 s. Em três das quatro posições, trocou o lance escolhido entre 1 s e 10 s. O lance escolhido a 10 s se repetiu em todas as quatro a 60 s. [Dados de busca](dados/elo-tempo-longo/stockfish-busca.json)
