import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import { Board, isInCheck } from "../core/src/index";
import { attacksRemaining, entries, winningAttack } from "../core/src/endgame-table";
import { ENDGAMES } from "../core/src/endgame-data";

type Table = typeof ENDGAMES[number];
const queen8 = ENDGAMES.find(t => t.dimensions === 4 && t.side === 8 && t.kind === "queen")!;
function position(k: number[], q: number[], d: number[], table: Table = queen8) {
  const board = new Board({ dimensions: table.dimensions, sizes: d.map(() => table.side), numPlayers: 2,
    turnOrder: [0,1], promotions: [null,null] });
  board.place(k, { player: 0, kind: "king" });
  board.place(q, { player: 0, kind: table.kind });
  board.place(d, { player: 1, kind: "king" });
  return board;
}

for (const table of ENDGAMES) {
  const counts = Array<number>(table.scale).fill(0);
  let replies = 0;
  for (const [key, distance] of entries(table)) {
    const axes = [3,2,1,0].slice(-table.dimensions).map(i => Math.floor(key / 256**i) % 256);
    const k = axes.map(x => (x >> 3) & 7);
    const q = axes.map(x => x & 7);
    const d = axes.map(x => x >> 6);
    const board = position(k, q, d, table);
    board.setCurrentPlayer(1);
    assert(!isInCheck(board, 0));
    if (table.kind === "queen" && table.dimensions === 4) assert(d.includes(0));
    assert.equal(attacksRemaining(table,k,q,d), distance);
    const moves = board.legalMoves(d);
    if (!moves.length) assert(isInCheck(board, 1));
    let worst = 0;
    for (const move of moves) {
      assert(!move.captures);
      const next = board.forkPosition();
      next.applyGeneratedMove(move);
      const win = winningAttack(next, table, k, q, move.to);
      assert(win, JSON.stringify({ k, q, d, move }));
      worst = Math.max(worst, win.attacks);
      replies++;
    }
    assert.equal(worst, distance);
    counts[worst]++;
  }
  if (table === queen8) assert.deepEqual(counts, [560, 1647, 3050, 598]);
  console.log(`${table.kind} ${table.side}^${table.dimensions} — motor conferiu ${entries(table).size} posições de mate forçado e ${replies} defesas legais.`);
}

// As posições de comparação têm distância conhecida antes do primeiro lance.
const tests: { k: number[]; q: number[]; d: number[]; ply: number }[] =
  JSON.parse(readFileSync(new URL("./provas8.json", import.meta.url), "utf8"));
const distribution = [0,0,0,0,0];
for (const { k, q, d, ply } of tests) {
  const board = position(k, q, d);
  assert(!isInCheck(board, 0) && !isInCheck(board, 1));
  assert.equal(winningAttack(board, queen8, k, q, d)?.attacks, ply);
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
        if (winningAttack(board, queen8, board.kingPos(0)!, q, board.kingPos(1)!)) wins++;
        turns++;
      }
      board.move(from,to);
    }
  }
  console.log(`${path} — ${wins} oportunidades de mate forçado em ${turns} turnos de ataque.`);
}
