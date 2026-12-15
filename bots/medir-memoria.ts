/** Compare a mesma sequência, jogando sempre o lance sem memória. */
import { defaultRules, standard2D, type EngineGame } from "../core/src/index";
import { BotMemory, chooseBotMove, playBotMove } from "../core/src/bots";

const game: EngineGame = { board: standard2D(), history: [], time: { flagged: [false, false] },
  rules: defaultRules(2), lastMover: null, eliminated: [], result: null, drawProposal: null,
  scoreLog: [], scores: [0, 0] };
const caches = [new BotMemory(), new BotMemory()];
function pick(memory?: BotMemory) {
  const list: number[] = [];
  const start = performance.now();
  const d = chooseBotMove({ ...game, board: game.board.snapshot() }, "mestre", {
    memory, random: () => 0, maxMs: Infinity, maxNodes: 7000, onDepth: (_, nodes) => list.push(nodes),
  });
  return { d, list, ms: performance.now() - start };
}

for (let i = 0; i < 24 && !game.result; i++) {
  const cold = pick();
  const hot = pick(caches[game.board.currentPlayer]);
  console.log(JSON.stringify({ i, cold, hot }));
  playBotMove(game, cold.d.move!);
}
