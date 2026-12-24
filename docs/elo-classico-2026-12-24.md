# Elo dos bots no xadrez clássico

Medição de 24/12/2026 com o motor do commit `2669ef1`. A escala é relativa ao Stockfish 18 da bancada. As faixas nas tabelas são intervalos aproximados de 90% e incluem a incerteza amostral do ajuste, condicionada à âncora.

Na série por nós, o Mestre obteve a maior estimativa pontual nos quatro tetos quando comparado ao Estrategista com o mesmo teto. O Tático com 1.200 nós venceu as oito partidas contra o Estrategista limitado a 120 nós. Em ambos os níveis de busca profunda, as faixas de 7.000 e 20.000 nós se sobrepõem.

## Resultados por nós

232 partidas. 220 tiveram desfecho. **V–E–D–I** indica vitórias, empates, derrotas e partidas interrompidas para cada perfil. Uma partida entre dois perfis aparece nas duas linhas.

| Bot | Teto de nós | Elo (faixa de 90%) | V–E–D–I |
|---|---:|---:|---:|
| 1 · Aleatório | 0 | 511 (132–889) | 0–1–15–0 |
| 2 · Capturador | 180 | 794 (509–1078) | 7–1–15–1 |
| 3 · Tático | 1.200 | 1091 (951–1230) | 19–2–30–5 |
| 4 · Estrategista | 120 | 776 (573–979) | 1–0–29–2 |
| 4 · Estrategista | 950 | 1324 (1192–1456) | 21–0–18–1 |
| 4 · Estrategista | 7.000 | 1672 (1502–1841) | 18–2–11–1 |
| 4 · Estrategista | 20.000 | 1756 (1561–1950) | 14–1–7–2 |
| 5 · Mestre | 120 | 1123 (975–1270) | 13–1–17–1 |
| 5 · Mestre | 950 | 1480 (1346–1614) | 27–1–12–0 |
| 5 · Mestre | 7.000 | 1830 (1650–2010) | 23–3–6–0 |
| 5 · Mestre | 20.000 | 1902 (1694–2109) | 17–1–4–2 |

## Resultados por tempo

Oito partidas por célula. As séries tiveram 46, 46, 37 desfechos em 48 partidas cada, na ordem da tabela.

| Bot | Prazo | PC | Android intermediário | Android de entrada |
|---|---:|---:|---:|---:|
| Estrategista | 100 ms | 1422 (1197–1648) | 1200 (998–1402) | 874 (455–1294) |
| Estrategista | 300 ms | 1600 (1344–1855) | 1486 (1273–1699) | 1320 (1104–1536) |
| Estrategista | 1 s | 1486 (1273–1699) | 1812 (1396–2228) | 1766 (1346–2185) |
| Mestre | 100 ms | 1399 (1203–1594) | 1231 (1023–1440) | 1766 (1346–2185) |
| Mestre | 300 ms | 1486 (1273–1699) | 1575 (1316–1834) | 1378 (1142–1615) |
| Mestre | 1 s | 1812 (1396–2228) | 1600 (1344–1855) | 1486 (1273–1699) |

A 100 ms, o perfil de entrada pesquisou cerca de 41% dos nós por lance do PC com o Estrategista e 38% com o Mestre. A taxa de partidas interrompidas foi maior no perfil de entrada (11 de 48, contra 2 de 48 no PC e 2 de 48 no intermediário). No caso do Mestre a 100 ms no perfil de entrada, foram seis vitórias e duas partidas abertas. A estimativa cai de 1.766 para 1.600 quando se passa a contar as duas partidas abertas como empates. As faixas amplas e essa sensibilidade pedem cautela ao ordenar os aparelhos por Elo.

### Placar e volume de busca por tempo

Cada célula traz V–E–D–I e a média de nós por jogada. As médias incluem todos os lances calculados. As partidas de cada ambiente podem chegar a posições diferentes.

| Bot | Prazo | PC | Android intermediário | Android de entrada |
|---|---:|---:|---:|---:|
| Estrategista | 100 ms | 4–0–2–2 · 1.258 nós | 2–1–5–0 · 706 nós | 0–0–6–2 · 518 nós |
| Estrategista | 300 ms | 7–0–1–0 · 2.749 nós | 6–0–2–0 · 2.133 nós | 3–0–3–2 · 1.218 nós |
| Estrategista | 1 s | 6–0–2–0 · 9.439 nós | 8–0–0–0 · 8.676 nós | 6–0–0–2 · 4.872 nós |
| Mestre | 100 ms | 5–0–3–0 · 718 nós | 2–1–4–1 · 459 nós | 6–0–0–2 · 273 nós |
| Mestre | 300 ms | 6–0–2–0 · 2.009 nós | 6–0–1–1 · 1.571 nós | 3–0–2–3 · 1.156 nós |
| Mestre | 1 s | 8–0–0–0 · 5.498 nós | 7–0–1–0 · 5.649 nós | 6–0–2–0 · 5.001 nós |

### Partidas e dados brutos

- Por nós · [PGN](dados/elo-classico-2026-12-24/nos.pgn) · [JSON](dados/elo-classico-2026-12-24/nos-result.json)
- PC · [PGN](dados/elo-classico-2026-12-24/pc.pgn) · [JSON](dados/elo-classico-2026-12-24/pc-result.json)
- Android intermediário · [PGN](dados/elo-classico-2026-12-24/android.pgn) · [JSON](dados/elo-classico-2026-12-24/android-result.json)
- Android de entrada · [PGN](dados/elo-classico-2026-12-24/android-entrada.pgn) · [JSON](dados/elo-classico-2026-12-24/android-entrada-result.json)

## Como a medição foi feita

- Xadrez clássico 8×8 para dois jogadores, com roque, en passant e promoção a dama, torre, bispo ou cavalo. O chess.js 1.4.0 verificou a legalidade dos lances e encerrou as partidas por mate ou empate. Em repetição tripla e pela regra dos 50 lances, a bancada assumiu que a parte habilitada pediu empate.
- Cada confronto foi jogado com as cores trocadas em quatro aberturas: Ruy López, Gambito da Dama Recusado, Siciliana Aberta e Índia do Rei. Os primeiros seis meios-lances foram fixos. Os bots jogaram no estilo Equilibrado, sem ponderação na vez do adversário e sem memória de busca entre jogadas.
- O Stockfish 18 rodou no host, com uma thread e 16 MB de hash por processo. A âncora usou `UCI_LimitStrength=true`, `UCI_Elo=1320` e 12.000 nós por lance. A série por nós também incluiu um Stockfish sem limitação de força em profundidade 1. A calibração oficial de `UCI_Elo` foi feita com outro controle de tempo. Os números desta medição pertencem à escala da bancada e não podem ser convertidos diretamente em rating FIDE ou de plataformas. [Documentação UCI do Stockfish](https://github.com/official-stockfish/Stockfish/wiki/UCI-Protocol-and-Stockfish-Commands)
- O ajuste de Elo usa a pontuação observada e adiciona um empate de regularização por confronto para obter estimativas finitas quando um lado vence todas. Partidas abertas aos 180 meios-lances foram excluídas das estimativas principais. Os JSONs trazem também o ajuste que dá meio ponto a cada lado nessas partidas. Os intervalos tratam as partidas como observações independentes, embora as aberturas sejam pareadas, e não incluem incerteza da âncora.
- Os níveis 1 a 3 usaram suas profundidades fixas e os tetos de nós do motor. Os níveis 4 e 5 foram medidos em quatro tetos de nós e em três prazos por jogada. Na série por nós, a bancada desativou o prazo de parede. Na série por tempo, os níveis 4 e 5 aprofundaram até o prazo, sem teto de nós definido. Os prazos de 100, 300 e 1.000 ms representam jogadas rápidas e não incluem o padrão de 10 s da interface.
- A série por nós usou cinco partidas simultâneas. Cada série por tempo usou três, com uma thread de busca por bot. No PC, a busca rodou em Node v26.12.1. No Android, rodou num Web Worker real na WebView 124.0.6367.219, dentro de um emulador Android 15 (API 35, x86-64, KVM). Os mesmos dois núcleos físicos do Ryzen foram usados para o motor local por tempo e para os dois AVDs. O árbitro e o Stockfish das séries Android rodaram nos demais núcleos.

| Ambiente por tempo | Recursos da busca |
|---|---|
| PC local | AMD Ryzen 5 8500G, dois núcleos físicos e quatro threads disponíveis à série |
| Android intermediário | 6 vCPUs, 8 GB de RAM, cota agregada de 1,6 núcleo do host |
| Android de entrada | 4 vCPUs, 4 GB de RAM, cota agregada de 0,8 núcleo do host |

As cotas valem para todo o AVD e são aplicadas a cada 5 ms. São dois perfis de desempenho simulados. O intermediário toma como referência a faixa do Honor 600 de 8 GB. O de entrada toma como referência a faixa do Moto G06 de 4 GB. A CPU continua sendo x86-64 em ambos os perfis. As cotas são escolhas da bancada, sem calibração direta contra resultados desses aparelhos físicos. O perfil de entrada é o cenário mais restrito testado. [Honor 600](https://www.notebookcheck.net/200-MPix-Kamera-6-400-mAh-Akku-und-8-000-nits-lohnt-der-Kauf-Test-Honor-600.1318399.0.html) · [Moto G06](https://motorola-mobility-en-xp--moli.custhelp.com/app/answers/detail/a_id/189449) · [Aceleração do Android Emulator](https://developer.android.com/studio/run/emulator-acceleration)

## Como repetir

As [matrizes da medição](dados/elo-classico-2026-12-24/) listam os perfis e confrontos. O arquivo `aberturas.json` fixa as quatro posições iniciais. A mesma compilação de Stockfish 18 (Linux AVX2) pode ser passada com `--stockfish`.

```bash
dados=docs/dados/elo-classico-2026-12-24
npm run bot:elo -- --matriz "$dados/nos.json" --livro "$dados/aberturas.json" --aberturas 4 --plies 180 --workers 5 \
  --stockfish /caminho/stockfish --json /tmp/nos.json --pgn /tmp/nos.pgn
npm run bot:elo -- --matriz "$dados/tempo.json" --livro "$dados/aberturas.json" --aberturas 4 --plies 180 --workers 3 \
  --stockfish /caminho/stockfish --json /tmp/pc.json --pgn /tmp/pc.pgn
```

No Android, inicie um AVD com imagem Android 15 x86-64. Este comando inicia o perfil intermediário. Para o de entrada, use `CPUQuota=80%`, `-cores 4` e `-memory 4096`. No host usado na medição, os CPUs lógicos 4, 5, 10 e 11 correspondem aos dois núcleos físicos reservados para a busca por tempo.

```bash
systemd-run --user --scope -p CPUQuota=160% -p CPUQuotaPeriodSec=5ms \
  taskset -c 4,5,10,11 "$ANDROID_HOME/emulator/emulator" -avd elo35 -port 5566 \
  -cores 6 -memory 8192 -gpu swiftshader_indirect -no-window -no-audio -no-snapshot
```

Em outro terminal, instale a bancada isolada depois que o Android iniciar. O script usa o SDK 36 para compilar o APK, que roda também na imagem de API 35.

```bash
bash bots/elo-android.sh emulator-5566 9222
npm run bot:elo -- --matriz "$dados/tempo.json" --livro "$dados/aberturas.json" --aberturas 4 --plies 180 --workers 3 \
  --stockfish /caminho/stockfish --android http://127.0.0.1:9222 \
  --json /tmp/android.json --pgn /tmp/android.pgn
```
