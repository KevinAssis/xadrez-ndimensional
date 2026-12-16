import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import { Board, isInCheck } from "../core/src/index";
import { attacksRemaining, winningAttack } from "../core/src/kqk8";
import { KQK8 } from "../core/src/kqk8-data";

function position(k: number[], q: number[], d: number[]) {
  const board = new Board({ dimensions: 4, sizes: [8,8,8,8], numPlayers: 2,
    turnOrder: [0,1], promotions: [null,null] });
  board.place(k, { player: 0, kind: "king" });
  board.place(q, { player: 0, kind: "queen" });
  board.place(d, { player: 1, kind: "king" });
  return board;
}

const counts = [0, 0, 0, 0];
let replies = 0;
for (const entry of KQK8) {
  const key = Math.floor(entry / 4);
  const axes = [3,2,1,0].map(i => Math.floor(key / 256**i) % 256);
  const k = axes.map(x => (x >> 3) & 7);
  const q = axes.map(x => x & 7);
  const d = axes.map(x => x >> 6);
  const board = position(k, q, d);
  board.setCurrentPlayer(1);
  assert(!isInCheck(board, 0));
  assert(d.includes(0));
  assert.equal(attacksRemaining(k,q,d), entry % 4);
  const moves = board.legalMoves(d);
  if (!moves.length) assert(isInCheck(board, 1));
  let worst = 0;
  for (const move of moves) {
    assert(!move.captures);
    const next = board.forkPosition();
    next.applyGeneratedMove(move);
    const win = winningAttack(next, k, q, move.to);
    assert(win, JSON.stringify({ k, q, d, move }));
    worst = Math.max(worst, win.attacks);
    replies++;
  }
  assert.equal(worst, entry % 4);
  counts[worst]++;
}
assert.deepEqual(counts, [560, 1647, 3050, 598]);
console.log(`Motor conferiu ${KQK8.length} posições de mate forçado e ${replies} defesas legais.`);

// As posições de comparação têm distância conhecida antes do primeiro lance.
const tests: { k: number[]; q: number[]; d: number[]; ply: number }[] =
  JSON.parse(readFileSync(new URL("./provas8.json", import.meta.url), "utf8"));
const distribution = [0,0,0,0,0];
for (const { k, q, d, ply } of tests) {
  const board = position(k, q, d);
  assert(!isInCheck(board, 0) && !isInCheck(board, 1));
  assert.equal(winningAttack(board, k, q, d)?.attacks, ply);
  distribution[ply]++;
}
assert.deepEqual(distribution, [0,0,20,20,20]);

// Aceita também os registros JSONL da série cubo8 para localizar momentos
// em que o atacante dispunha de uma sequência forçada.
for (const path of process.argv.slice(2)) {
  let turns = 0, wins = 0;
  for (const line of readFileSync(path, "utf8").trim().split("\n")) {
    const game = JSON.parse(line);
    assert.equal(game.series, "cubo8");
    const square = (kind: string, player: number) => Object.keys(game.initial).find(key =>
      game.initial[key].kind === kind && game.initial[key].player === player)!.split("_").map(Number);
    const board = position(square("king",0), square("queen",0), square("king",1));
    for (const [from,to] of game.trace) {
      if (board.currentPlayer === 0) {
        const q = [...board.iterPieces(0)].find(([,p]) => p.kind === "queen")![0];
        if (winningAttack(board, board.kingPos(0)!, q, board.kingPos(1)!)) wins++;
        turns++;
      }
      board.move(from,to);
    }
  }
  console.log(`${path} — ${wins} oportunidades de mate forçado em ${turns} turnos de ataque.`);
}
