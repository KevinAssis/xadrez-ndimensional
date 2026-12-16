import { expect, it } from "vitest";
import { Board, defaultRules, type EngineGame } from "../index";
import { chooseBotMove, playBotMove } from "../bots";
import { attacksRemaining, exactQueenEndgame, winningAttack } from "../kqk8";
import type { Position } from "../types";

function setup(k: Position, q: Position, d: Position, player = 0): EngineGame {
  const board = new Board({ dimensions: 4, sizes: [8,8,8,8], numPlayers: 2,
    turnOrder: [0,1], promotions: [null,null] });
  board.place(k, { player, kind: "king" });
  board.place(q, { player, kind: "queen" });
  board.place(d, { player: 1-player, kind: "king" });
  board.setCurrentPlayer(player);
  return { board, rules: defaultRules(4), scores: [0,0], scoreLog: [], history: [], lastMover: null,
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
  expect(attacksRemaining(k,q,d)).toBe(Infinity);
  const safe = moves.filter(move => {
    const next = game.board.forkPosition();
    next.applyGeneratedMove(move);
    const win = winningAttack(next, k, q, move.to);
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
  expect(exactQueenEndgame(board, Infinity)?.attacks).toBe(4);
  expect(board.snapshot()).toEqual(snapshot);
  game.rules.victory = "score";
  expect(pick(game).forcedMateIn).toBeUndefined();
  const teams = new Board({ dimensions: 4, sizes: [8,8,8,8], numPlayers: 4,
    turnOrder: [0,1,2,3], promotions: [null,null,null,null], teams: [0,1,0,1] });
  for (const [pos, piece] of board.iterPieces()) teams.place(pos, piece);
  expect(exactQueenEndgame(teams, Infinity)).toBeUndefined();
  const duck = Board.fromSnapshot({ ...snapshot, duckChess: true });
  expect(exactQueenEndgame(duck, Infinity)).toBeUndefined();
  const wall = Board.fromSnapshot(snapshot);
  wall.place([7,7,7,7], { kind: "wall", player: -1 });
  expect(exactQueenEndgame(wall, Infinity)).toBeUndefined();
  const interior = setup([0,0,0,0], [7,7,3,2], [3,3,3,3]);
  expect(exactQueenEndgame(interior.board, Infinity)).toBeUndefined();
  expect(interior.result).toBeNull();
});
