# Versões dos bots e a meta de 2.000 Elo

A [calibração histórica do Estrategista](../bots/elo-estrategista-historico.json), que já existia no commit `5858ad4`, registra **2.082 Elo** com 20.000 nós, 7,5 pontos em 12 partidas e faixa aproximada de 90% de 1.919–2.245. A série de [24/12/2026](elo-classico-2026-12-24.md) estimou o Estrategista atual em 1.756 e o Mestre em 1.902 com 20.000 nós, usando uma escala ancorada no Stockfish com `UCI_Elo=1320`. A diferença entre séries combina versões, adversários e amostragem.

## Comparação direta com a referência de 2.000

O reteste usou o mesmo Stockfish 18, com `UCI_LimitStrength=true`, `UCI_Elo=2000` e 12.000 nós por lance. Com uma thread e hash de 16 MB, o árbitro jogou quatro aberturas com as cores trocadas para cada perfil. A busca dos candidatos teve teto de 20.000 nós, sem limite de tempo. O chess.js verificou as partidas de xadrez clássico, com interrupção aos 180 meios-lances.

| Bot | Vitórias | Empates | Derrotas | Interrupções | Elo em partidas concluídas (faixa de 90%) |
|---|---:|---:|---:|---:|---:|
| Estrategista de `5858ad4` | 5 | 0 | 1 | 2 | 2.226 (1.962–2.489) |
| Estrategista de `2669ef1` | 2 | 0 | 6 | 0 | 1.834 (1.621–2.047) |
| Mestre de `2669ef1` | 2 | 1 | 3 | 2 | 1.950 (1.732–2.168) |

Na sensibilidade que dá meio ponto às partidas interrompidas, o Estrategista antigo fez **6/8** e o atual **2/8**. Isso dá evidência a favor de uma regressão do Estrategista nas condições testadas. As faixas ainda se sobrepõem, e a amostra reflete somente quatro aberturas.

[PGN do reteste do Estrategista](dados/elo-meta-2000/estrategista.pgn) · [JSON do reteste](dados/elo-meta-2000/estrategista.json)

Tratando as interrupções como empates, o Mestre marcou **3,5/8** e ficou em **1.961** na escala ancorada em 2.000. O resultado é compatível com a meta e ainda não a confirma para o Mestre.

[PGN do reteste do Mestre](dados/elo-meta-2000/mestre.pgn) · [JSON do reteste](dados/elo-meta-2000/mestre.json)

## Protótipo clássico no perfil Android de entrada

O **Stockfish.js 18 Lite de uma thread** venceu **16 de 16 partidas** com `go movetime 100` na WebView Android. O árbitro usou oito aberturas com troca de cores e a mesma referência Stockfish 18 com `UCI_Elo=2000` e 12.000 nós por lance. Todas as partidas terminaram em mate. O candidato rodou em WebAssembly com hash de 16 MB dentro do AVD Android 15 x86-64, com 4 vCPUs, 4 GB de RAM e cota de 0,8 núcleo do host compartilhada por três partidas simultâneas. O árbitro e a referência rodaram no host.

Isso demonstra que um motor especializado ultrapassa a referência de 2.000 nas condições simuladas. Uma série perfeita contra um único adversário dá um limite de comparação e deixa o Elo pontual dependente da regularização. O ensaio mede um protótipo, com escopo de xadrez clássico, e o desempenho em um celular físico depende da WebView, da CPU e do orçamento configurado.

[Stockfish.js 18 Lite usado no protótipo](https://github.com/nmrugg/stockfish.js/releases/tag/v18.0.0) · [PGN do protótipo](dados/elo-meta-2000/lite-2000.pgn) · [JSON do protótipo](dados/elo-meta-2000/lite-2000.json)

## Nova busca tática dos bots próprios

A busca profunda pode reaproveitar avaliações de capturas e respostas ao xeque quando chega de novo à mesma posição, com o mesmo horizonte e a mesma distância da raiz. O cache preserva os limites do alfa-beta e fica restrito à busca em andamento.

Contra a referência UCI 2000 da seção anterior, o **Nível 5 com 20.000 nós** marcou **4,5/8** (4 vitórias, 1 empate e 3 derrotas), para uma estimativa de **2.039 Elo** com faixa aproximada de 90% de **1.847–2.230**. O Nível 5 anterior marcou 3,5/8 contando as duas partidas interrompidas como empates. A estimativa pontual dessa primeira amostra ultrapassou 2.000. Veja a validação independente abaixo.

Também foram testados 60.000 nós, com **3,5/8** contando a partida interrompida como empate. O duelo com o motor anterior no modelo 3D **Dois campos**, a 950 nós, teve quatro partidas abertas aos 80 meios-lances. Esse duelo ficou sem desfecho e Elo de referência vale somente para o clássico.

[PGN e resultados do Nível 5](dados/elo-meta-2000/nivel5-cache-tatica.pgn) · [Ajustes e confrontos](dados/elo-meta-2000/nivel5-cache-tatica.json) · [Duelo 3D](dados/elo-meta-2000/nivel5-cache-tatica-3d.jsonl)

## Validação independente do Nível 5

Uma rodada independente usou oito novas aberturas, com troca de cores, a mesma versão do motor e o mesmo teto de 20.000 nós. A referência foi Stockfish 18 com `UCI_Elo=2000` e 12.000 nós por jogada. O chess.js conferiu os lances e os desfechos. O limite foi de 180 meios-lances por partida.

| Série | Total | Vitórias | Empates | Derrotas | Interrupções | Elo (faixa de 90%) | Elo contando interrupções como empates |
|---|---:|---:|---:|---:|---:|---:|---:|
| Primeira amostra | 8 | 4 | 1 | 3 | 0 | 2.039 (1.847–2.230) | 2.039 |
| Validação independente | 16 | 3 | 2 | 9 | 2 | 1.853 (1.692–2.014) | 1.872 |
| As duas séries | 24 | 7 | 3 | 12 | 2 | 1.923 (1.801–2.045) | 1.930 |

A estimativa independente ficou abaixo de 2.000. A primeira amostra, isoladamente, não sustenta a conclusão de que o Nível 5 atingiu a meta. O painel usa a estimativa combinada de 1.923 Elo para a busca atual a 20.000 nós. A faixa é aproximada e condicionada à calibração da referência.

[Aberturas](dados/elo-meta-2000/aberturas-validacao-nivel5.json) · [Matriz](dados/elo-meta-2000/matriz-validacao-nivel5.json) · [PGN da validação](dados/elo-meta-2000/nivel5-validacao.pgn) · [Resultado bruto](dados/elo-meta-2000/nivel5-validacao.json) · [Resultado combinado](dados/elo-meta-2000/nivel5-validacao-resumo.json)
