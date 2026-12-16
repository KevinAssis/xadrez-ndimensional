import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import { Board, defaultRules, isInCheck, type EngineGame } from "../../core/src/index";
import { queenSiege } from "../../core/src/strategy";
import { loadQueenValue, queenFeatures } from "../valor-4d";
import { playBotMove } from "../../core/src/bots";

const model = process.argv[3] && loadQueenValue(process.argv[3]);
const logs: { end: number; states: number[][]; stats?: number[]; t: number;
  features?: number[]; predictions?: number[] }[] = JSON.parse(readFileSync(process.argv[2], "utf8"));
let plies = 0, checks = 0;
for (const { end, states, stats, t: selected, features, predictions } of logs) {
  const board = new Board({ dimensions: 4, sizes: [8,8,8,8], numPlayers: 2, turnOrder: [0,1], promotions: [null,null] });
  const game: EngineGame = { board, history: [], rules: defaultRules(4), scores: [0,0], scoreLog: [],
    time: { flagged: [false,false] }, lastMover: null, result: null, eliminated: [], drawProposal: null };
  const pos = (t: number, i: number) => states[t].slice(i*4, i*4+4);
  board.place(pos(0,0), { player: 0, kind: "king" });
  board.place(pos(0,1), { player: 0, kind: "queen" });
  board.place(pos(0,2), { player: 1, kind: "king" });
  assert(!isInCheck(board, 0) && !isInCheck(board, 1));
  const length = end === 0 ? states.length-1 : 2*Math.abs(end)-Number(end > 0);
  for (let t = 1; t <= length; t++) {
    assert.equal(game.result, null);
    const changed = [0,1,2].filter(i => pos(t,i).join() !== pos(t-1,i).join());
    assert.equal(changed.length, 1);
    const i = changed[0];
    const from = pos(t-1,i), to = pos(t,i);
    if (stats && t === 2*selected-1 && (!end || selected < Math.abs(end))) {
      const king = pos(t,2);
      const assess = queenSiege(board, 0, king, true, undefined, true)!;
      const move = board.legalMoves(from).find(m => m.to.every((x,j) => x === to[j]))!;
      const measured = assess(move, board.get(from)!)!.stats;
      assert.deepEqual(measured, stats);
      if (model) {
        assert(features?.length === 32 && predictions?.length === 4);
        const input = queenFeatures(pos(t,0), pos(t,1), king, stats);
        const output = model.predict(pos(t,0), pos(t,1), king, stats);
        assert(input.every((x,i) => Math.abs(x - features[i]) < 1e-6));
        assert(output.every((x,i) => Math.abs(x - predictions[i]) < 1e-5));
      }
      checks++;
    }
    playBotMove(game, { from, to });
    plies++;
  }
  assert.equal(game.result?.type, end > 0 ? "checkmate" : end < 0 ? "draw" : undefined);
}
if (logs[0]?.stats) assert(checks > 0);
console.log(`Motor validou ${plies} lances em ${logs.length} partidas da GPU e ${checks} medições de fugas.`);
