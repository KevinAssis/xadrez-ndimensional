# N-dimensional chess

**English** · [Português](README.md)

Play classic chess or design your own variant on a 2D, 3D, or 4D board. This project explores how chess rules extend to more axes and games with **2 to 24 players**, with a board editor and a rules engine shared by the game and its bots.

## How the game works

- **Classic 8×8.** Start with the traditional two-player setup and win by checkmate.
- **Custom boards.** Set the size of each axis, starting positions, turn order, and where each player's pawns promote. Save your setup as a template to use it again.
- **More dimensions.** The board is shown in 2D slices. Use the board controls to move between slices, swap axes, or show all slices at once. The unicorn moves along three-axis diagonals and the balloon along four-axis diagonals.
- **Variants.** With three or more players, choose between scoring and elimination. Add walls and variant pieces. In Duck Chess, move the duck after your move to block a square. The illustrated in-game guide shows how the pieces move.
- **Multiplayer.** Combine accounts on separate browsers, guests on the same device, and bots. Games have chat, move history with replay, and optional clocks.

The game interface is in Brazilian Portuguese.

## Screenshots

### Desktop

![2D game with a classic board and a move history panel](docs/screenshots/classico-2d.png)

*Classic 8×8 with move history.*

![4D game with three players and four 2D slices arranged by Y and W](docs/screenshots/tabuleiro-4d.png)

*Expanded 4D board showing all four combinations of Y and W.*

### Mobile

| Classic 8×8 with the knight's legal moves | Expanded 4D board with all four slices |
| --- | --- |
| <img src="docs/screenshots/classico-2d-mobile.png" width="260" alt="Classic game on a phone with a knight selected and its legal moves highlighted"> | <img src="docs/screenshots/tabuleiro-4d-mobile.png" width="260" alt="Expanded 4D game on a phone with four slices and game shortcuts at the bottom"> |

[See the classic pieces, amazon, unicorn, balloon, and duck at two sizes.](docs/screenshots/silhuetas.png)

## Run locally

Use **Node.js 26** with npm. From the root of the clone, run:

```sh
npm ci
npm run dev
```

Open the address printed by Vite, usually [http://localhost:5174](http://localhost:5174). The API listens on port `4643`, and Vite proxies requests to `/api`. Press **Ctrl+C** to stop both services.

Create an account, open **Novo jogo** (New game), and select **Padrão 8x8** (Standard 8×8) to try a match. Join one seat, fill the other with a second account, a guest, or **Adicionar bot** (Add bot), then click **Iniciar** (Start). Keep the account that added the bot signed in to a browser tab or a [bot service on PC, Termux or Android](docs/servicos-bots.md). The server assigns turns and validates moves.

## Run the production build

```sh
npm ci
npm run build
npm start
```

Open [http://localhost:4643](http://localhost:4643). One process serves the frontend, API, and WebSocket. Use `PORT` to change the port and `XADREZ_DATA_DIR` to choose where to store data. Accounts, games, and global templates are stored in `server/data/` by default.

On first startup the server creates an administrator account with the default password `admin`. To host an internet-facing instance, change that password on a trusted network before exposing the service and use HTTPS with WebSocket support.

## Project structure and development

| Directory | Contents |
| --- | --- |
| [`core/`](core/) | TypeScript engine for move validation, game rules, and bot move selection |
| [`server/`](server/) | Express API, JSON persistence, and WebSocket updates |
| [`web/`](web/) | Svelte 5 frontend with Vite |
| [`bots/`](bots/) | Command-line bot, simulations, and calibration against Stockfish |
| [`android/`](android/) | Android app with the game, bots and notifications |

```sh
npm test                               # Engine tests
npm run typecheck                      # Engine and server type checks
npm run bot -- --ajuda                  # Command-line bot options
npm run bot:simular -- --rounds 2 --plies 70
```

When filing a GitHub issue, include the game rules, board dimensions, and steps to reproduce the problem. Pull requests are welcome.

## Xadrez on Android

The APK bundles the full game frontend and uses the selected server for accounts, games and shared templates. Android notifications cover new turns, low time and the daily summary. Tap a game notification to open the board inside the app.

On first launch, select **Abrir jogo** (Open game) to confirm the Waifly address or save another server. Sign in, then tap the bell on the game bar to open **Servidor, bots e avisos** (Server, bots and notifications). Select **Iniciar monitoramento sem prazo** (Start monitoring without a time limit) for background monitoring and enabled bots. The ongoing monitoring notification also opens this screen.

To build, install the repository dependencies, JDK 17 or newer, and the Android SDK with platform 36 and Build Tools 36.0.0. Set `ANDROID_HOME` if your SDK is outside `~/Android/Sdk`.

```sh
npm run android:build
adb install -r android/dist/xadrez-debug.apk
```

To test against a local backend from the official Android emulator, use `http://10.0.2.2:4643` as the server address. Keep Android System WebView up to date.

## License

The project's original code, documentation, and artwork are available under the [MIT License](LICENSE). You can fork, modify, redistribute, and use the code in other projects, including commercial projects, as long as you retain the copyright and license notices.

## Credits

The GIFs in `web/public/pieces/alfaerie/` are from [Alfaerie Variant Chess Graphics](https://www.chessvariants.com/graphics.dir/alfaerie/) by David Howe, based on Eric Bentzen's Chess Alpha font. The author's page grants permission to download and use the graphics. The game renders SVG paths traced from the original `alfaerie.zip` GIFs and applies player colors when displaying the pieces. The balloon and duck are original illustrations under the MIT License.
