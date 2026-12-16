import { expect, it } from "vitest";
import { Board, defaultRules, type EngineGame } from "../index";
import { chooseBotMove, playBotMove } from "../bots";
import { attacksRemaining, exactEndgame, tableFor, winningAttack } from "../endgame-table";
import type { Position } from "../types";

function setup(k: Position, q: Position, d: Position, player = 0, side = 8, kind: "queen" | "amazon" = "queen"): EngineGame {
  const board = new Board({ dimensions: d.length, sizes: d.map(() => side), numPlayers: 2,
    turnOrder: [0,1], promotions: [null,null] });
  board.place(k, { player, kind: "king" });
  board.place(q, { player, kind });
  board.place(d, { player: 1-player, kind: "king" });
  board.setCurrentPlayer(player);
  return { board, rules: defaultRules(d.length), scores: [0,0], scoreLog: [], history: [], lastMover: null,
    eliminated: [], drawProposal: null, time: { flagged: [false,false] }, result: null };
}

function pick(game: EngineGame) {
  return chooseBotMove({ ...game, board: game.board.snapshot() }, "mestre",
    { maxMs: Infinity, maxNodes: 1, random: () => 0 });
}

it.each([0,1])("o Mestre dá mate em quatro contra a defesa mais longa, atacante %i", player => {
  const transform = ([a,b,c,d]: Position) => player ? [7-c,d,7-b,a] : [a,b,c,d];
  const game = setup(transform([1,1,2,3]), transform([0,3,3,6]), transform([0,0,0,0]), player);
  for (let ply = 0; ply < 7; ply++) {
    const decision = pick(game);
    if (ply % 2 === 0 && ply < 6) expect(decision.forcedMateIn).toBe(4-ply/2);
    expect(game.result).toBeNull();
    playBotMove(game, decision.move!);
  }
  expect(game.result).toMatchObject({ type: "checkmate", winner: player });
});

it("encontra a única saída entre doze armadilhas de mate em dois", () => {
  const k = [0,0,3,2], q = [1,1,2,2], d = [0,0,0,1];
  const game = setup(k,q,d);
  game.board.setCurrentPlayer(1);
  const moves = game.board.legalMoves(d);
  expect(moves).toHaveLength(13);
  const table = tableFor(game.board, "queen")!;
  expect(attacksRemaining(table,k,q,d)).toBe(Infinity);
  const safe = moves.filter(move => {
    const next = game.board.forkPosition();
    next.applyGeneratedMove(move);
    const win = winningAttack(next, table, k, q, move.to);
    if (win) expect(win.attacks).toBe(2);
    return !win;
  });
  expect(safe.map(m => m.to)).toEqual([[1,1,1,0]]);
  expect(pick(game).move?.to).toEqual(safe[0].to);
});

it("captura a dama sem proteção e empata por material", () => {
  const game = setup([5,5,5,5], [1,1,1,1], [0,0,0,0]);
  game.board.setCurrentPlayer(1);
  playBotMove(game, pick(game).move!);
  expect(game.result).toMatchObject({ type: "draw", reason: "material" });
});

it("deixa a posição em aberto no interior e exclui paredes, times e pontos", () => {
  const game = setup([1,1,2,3], [0,3,3,6], [0,0,0,0]);
  const board = game.board;
  const snapshot = board.snapshot();
  expect(exactEndgame(board, Infinity)?.attacks).toBe(4);
  expect(board.snapshot()).toEqual(snapshot);
  game.rules.victory = "score";
  expect(pick(game).forcedMateIn).toBeUndefined();
  const teams = new Board({ dimensions: 4, sizes: [8,8,8,8], numPlayers: 4,
    turnOrder: [0,1,2,3], promotions: [null,null,null,null], teams: [0,1,0,1] });
  for (const [pos, piece] of board.iterPieces()) teams.place(pos, piece);
  expect(exactEndgame(teams, Infinity)).toBeUndefined();
  const duck = Board.fromSnapshot({ ...snapshot, duckChess: true });
  expect(exactEndgame(duck, Infinity)).toBeUndefined();
  const wall = Board.fromSnapshot(snapshot);
  wall.place([7,7,7,7], { kind: "wall", player: -1 });
  expect(exactEndgame(wall, Infinity)).toBeUndefined();
  const interior = setup([0,0,0,0], [7,7,3,2], [3,3,3,3]);
  expect(exactEndgame(interior.board, Infinity)).toBeUndefined();
  expect(interior.result).toBeNull();
});

it.each([
  ["queen", 8, [0,2,4], [4,1,1], [0,0,0], 9],
  ["queen", 7, [1,1,2,3], [1,1,4,1], [0,0,0,2], 5],
  ["amazon", 7, [0,2,3,2], [5,1,1,2], [0,0,0,2], 8],
  ["amazon", 8, [0,1,1,4], [4,1,1,1], [0,0,0,0], 7],
] as const)("converte o mate mais longo de %s com lado %i", (kind, side, k, q, d, attacks) => {
  const reflect = (p: Position) => p.map(x => side-1-x).reverse();
  const game = setup(reflect(k), reflect(q), reflect(d), 0, side, kind);
  for (let ply = 0; ply < 2*attacks-1; ply++) {
    const decision = pick(game);
    if (ply % 2 === 0 && ply < 2*attacks-2) expect(decision.forcedMateIn).toBe(attacks-ply/2);
    expect(game.result).toBeNull();
    playBotMove(game, decision.move!);
  }
  expect(game.result).toMatchObject({ type: "checkmate", winner: 0 });
});
