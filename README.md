# Xadrez n-dimensional

[English](README.en.md) · **Português**

Jogue xadrez clássico ou invente sua própria variante em um tabuleiro 2D, 3D ou 4D. O projeto explora como as regras do xadrez se estendem a mais eixos e a partidas com **2 a 24 jogadores**, com um editor de tabuleiro e um motor de regras compartilhado entre o jogo e os bots.

## Como é o jogo

- **Clássico 8×8.** Comece com a disposição tradicional para dois jogadores e vença por xeque-mate.
- **Tabuleiros personalizados.** Escolha o tamanho de cada eixo, a posição inicial das peças, a ordem dos turnos e onde os peões de cada jogador promovem. Salve a configuração como template para reutilizar.
- **Mais dimensões.** O tabuleiro é exibido em fatias 2D. Use os controles para percorrer as fatias, trocar os eixos ou mostrar todas de uma vez. O unicórnio percorre diagonais de três eixos e o balão, de quatro.
- **Variantes.** Com três ou mais jogadores, escolha entre pontuação e eliminação. Acrescente paredes e peças de variantes. No modo Pato, mova o pato depois do lance para bloquear uma casa. O guia ilustrado no jogo mostra como as peças se movem.
- **Multijogador.** Combine contas em navegadores diferentes, convidados no mesmo aparelho e bots. As partidas têm chat, histórico com replay e relógio opcional.

A interface do jogo está em português do Brasil. Veja também [como os bots avaliam a estrutura dos peões e procuram mate em 4D](docs/estrategias-nd.md).

## Capturas de tela

### Computador

![Partida 2D com o tabuleiro clássico e o histórico de lances ao lado](docs/screenshots/classico-2d.png)

*Clássico 8×8 com histórico de lances.*

![Partida em 4D com três jogadores e quatro fatias 2D organizadas por Y e W](docs/screenshots/tabuleiro-4d.png)

*Tabuleiro 4D expandido, com as quatro combinações de Y e W visíveis.*

### Celular

| Clássico 8×8 com os destinos do cavalo | Tabuleiro 4D com as quatro fatias abertas |
| --- | --- |
| <img src="docs/screenshots/classico-2d-mobile.png" width="260" alt="Partida clássica no celular, com o cavalo selecionado e os destinos disponíveis marcados"> | <img src="docs/screenshots/tabuleiro-4d-mobile.png" width="260" alt="Partida 4D no celular, em modo expandido com quatro fatias e atalhos na parte inferior"> |

[Veja as peças clássicas, a amazona, o unicórnio, o balão e o pato em dois tamanhos.](docs/screenshots/silhuetas.png)

## Rodar localmente

Use **Node.js 26** com npm. Na raiz do clone, execute:

```sh
npm ci
npm run dev
```

Abra o endereço mostrado pelo Vite, normalmente [http://localhost:5174](http://localhost:5174). A API usa a porta `4643` e o Vite encaminha as chamadas a `/api`. Encerre os serviços com **Ctrl+C**.

Crie uma conta na tela inicial, abra **Novo jogo** e escolha **Padrão 8x8** para experimentar. Inscreva-se em uma vaga, preencha a outra com outra conta, um convidado ou **Adicionar bot** e clique em **Iniciar**. Mantenha a conta responsável conectada em uma aba ou em um [serviço de bots no PC, Termux ou Android](docs/servicos-bots.md). O servidor distribui e valida os lances.

## Rodar o build

```sh
npm ci
npm run build
npm start
```

Abra [http://localhost:4643](http://localhost:4643). Um processo serve o frontend, a API e o WebSocket. Use `PORT` para mudar a porta e `XADREZ_DATA_DIR` para escolher onde guardar os dados. Por padrão, contas, partidas e templates globais ficam em `server/data/`.

A primeira inicialização cria a conta administrativa com a senha padrão `admin`. Para hospedar uma instância acessível pela internet, troque essa senha em uma rede confiável antes de disponibilizar o serviço e use HTTPS com suporte a WebSocket.

## Estrutura e desenvolvimento

| Diretório | Conteúdo |
| --- | --- |
| [`core/`](core/) | Motor TypeScript que valida movimentos, aplica regras e escolhe lances dos bots |
| [`server/`](server/) | API Express, persistência em JSON e atualizações via WebSocket |
| [`web/`](web/) | Interface em Svelte 5 com Vite |
| [`bots/`](bots/) | Cliente de terminal, simulações e calibração contra Stockfish |
| [`android/`](android/) | Aplicativo Android com jogo, bots e avisos |

```sh
npm test                               # Testes do motor
npm run typecheck                      # Checagem de tipos do motor e do servidor
npm run bot -- --ajuda                  # Opções do bot de terminal
npm run bot:simular -- --rounds 2 --plies 70
```

Para relatar um problema no GitHub, inclua as regras da partida, as dimensões do tabuleiro e os passos para reproduzir. Pull requests são bem-vindos.

## Bots

Em **Adicionar bot**, escolha **Stockfish** para uma partida que comece na formação clássica 8×8, com dois jogadores e promoção a dama, torre, bispo ou cavalo. A opção usa o Stockfish.js 18 Lite de uma thread no navegador ou no APK 1.9.0. Os bots próprios aparecem como **Nível 1** a **Nível 5** e continuam disponíveis nas variantes. O roque generalizado usado pelo Xadrez 960 do aplicativo tem regras diferentes do Xadrez 960 da engine.

Para calcular num PC ou no Termux, o [serviço de bots](docs/servicos-bots.md) aceita `--stockfish CAMINHO`, com um executável Stockfish instalado. [Medições de força e método](docs/elo-meta-2000.md).

## Xadrez no Android

O APK inclui o frontend completo do jogo e reaproveita a conta, as partidas e os templates globais do servidor escolhido. Os avisos de turno, de relógio e o resumo diário usam notificações Android. Toque num aviso para abrir a partida dentro do app.

Na primeira abertura, toque em **Abrir jogo** para confirmar o endereço do Waifly ou salve o endereço de outra instância. Entre com sua conta. Toque no sino da barra do jogo para abrir **Servidor, bots e avisos**. Use **Iniciar monitoramento sem prazo** para acompanhar as partidas e executar os bots habilitados em segundo plano. A notificação **Xadrez em segundo plano** também abre essa tela.

O botão **Atualizar interface** aparece quando o servidor oferece uma revisão mais nova. Quando há um APK novo, toque em **Baixar e instalar** e confirme a instalação no Android. Na primeira migração, a interface dos APKs anteriores oferece um endereço para abrir no navegador.

Para publicar uma atualização, gere o APK e a interface assinada a partir do mesmo commit da `main`. Anexe o APK à release pública estável no GitHub com o nome `xadrez-android-v<versionName>.apk`, usando três componentes na versão. Incremente também o `versionCode` do Android a cada APK distribuído.

Para compilar, instale as dependências do repositório, um JDK 17 ou mais recente e o Android SDK com a plataforma 36 e Build Tools 36.0.0. Se o SDK estiver fora de `~/Android/Sdk`, defina `ANDROID_HOME`.

```sh
npm run android:build
adb install -r android/dist/xadrez-debug.apk
```

Para testar com o backend local no emulador oficial do Android, aponte o app para `http://10.0.2.2:4643`. Mantenha o Android System WebView atualizado.

## Licença

O código, a documentação e os gráficos originais do projeto estão sob a [licença MIT](LICENSE). Você pode fazer forks, modificar, redistribuir e usar o código em outros projetos, inclusive comerciais, mantendo os avisos de copyright e de licença.

O Stockfish.js é executado como um motor separado via UCI e distribuído com a [GPLv3](web/public/stockfish/GPL-3.0.txt) e a [referência ao código-fonte e à compilação](web/public/stockfish/SOURCE.txt).

## Créditos

Os GIFs em `web/public/pieces/alfaerie/` são da coleção [Alfaerie Variant Chess Graphics](https://www.chessvariants.com/graphics.dir/alfaerie/), de David Howe, baseada na fonte Chess Alpha de Eric Bentzen. A página do autor permite baixar e usar os gráficos. O jogo usa curvas SVG traçadas a partir dos GIFs do `alfaerie.zip` original e aplica as cores dos jogadores ao exibir as peças. O balão e o pato são ilustrações próprias sob a licença MIT.
