import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import { Board, defaultRules, isInCheck, type EngineGame } from "../../core/src/index";
import { playBotMove } from "../../core/src/bots";

const logs: { end: number; states: number[][] }[] = JSON.parse(readFileSync(process.argv[2], "utf8"));
let plies = 0;
for (const { end, states } of logs) {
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
    playBotMove(game, { from: pos(t-1,i), to: pos(t,i) });
    plies++;
  }
  assert.equal(game.result?.type, end > 0 ? "checkmate" : end < 0 ? "draw" : undefined);
}
console.log(`Motor validou ${plies} lances em ${logs.length} partidas da GPU.`);
