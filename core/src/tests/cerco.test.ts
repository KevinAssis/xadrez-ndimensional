import { it, expect } from "vitest";
import { Board, defaultRules, type EngineGame, type Position } from "../index";
import { chooseBotMove, playBotMove } from "../bots";
import { exactEndgame } from "../endgame-table";

function state(board: Board): EngineGame {
  return { board, rules: defaultRules(board.d), scores: [0,0], history: [], scoreLog: [],
    time: { flagged: [false,false] }, result: null, drawProposal: null, lastMover: null, eliminated: [] };
}

function pick(board: Board, maxNodes = 950) {
  return chooseBotMove({ ...state(board), board: board.snapshot() }, "mestre",
    { maxMs: Infinity, maxNodes, timed: true, random: () => 0 });
}

function setup(sizes: number[], k: Position, q: Position, d: Position) {
  const board = new Board({ dimensions: sizes.length, sizes, numPlayers: 2,
    turnOrder: [0,1], promotions: [null,null] });
  board.place(k, { player: 0, kind: "king" });
  board.place(q, { player: 0, kind: "queen" });
  board.place(d, { player: 1, kind: "king" });
  return board;
}

// Jogue cada resposta no motor, sem consultar a avaliação do cerco.
function prove(board: Board, expectedReplies: number) {
  const snapshot = board.snapshot();
  const decision = pick(board);
  expect(board.snapshot()).toEqual(snapshot);
  expect(decision).toMatchObject({ forcedMateIn: 2, mateReplies: expectedReplies });
  const game = state(board.forkPosition());
  playBotMove(game, decision.move!);
  expect(game.result).toBeNull();
  const replies = game.board.legalMoves(game.board.kingPos(1)!);
  expect(replies).toHaveLength(expectedReplies);
  for (const reply of replies) {
    const branch = state(game.board.forkPosition());
    playBotMove(branch, reply);
    expect(branch.result).toBeNull();
    playBotMove(branch, pick(branch.board).move!);
    expect(branch.result).toMatchObject({ type: "checkmate", winner: 0 });
  }
  return decision.move!;
}

it("usa a parede para fechar o cerco com o cavalo e reconhece a fuga ao retirá-la", () => {
  const board = setup([5,6,4], [3,0,2], [1,2,2], [3,2,3]);
  board.place([2,0,2], { player: 0, kind: "knight" });
  const door = [2,2,2];
  board.place(door, { player: -1, kind: "wall" });
  const move = prove(board, 2);
  expect(move.to).toEqual([3,4,2]);
  board.take(door);
  const game = state(board);
  playBotMove(game, move);
  expect(board.legalMoves(board.kingPos(1)!)).toHaveLength(3);
  playBotMove(game, { from: [3,2,3], to: door });
  expect(game.result).toBeNull();
  // A terceira fuga sobrevive a todos os ataques imediatos.
  for (const [from] of board.iterPieces(0)) {
    for (const finish of board.legalMoves(from)) {
      const branch = state(board.forkPosition());
      playBotMove(branch, finish);
      expect(branch.result?.type).not.toBe("checkmate");
    }
  }
});

it("confirma todas as 17 saídas antes de anunciar mate em dois no retângulo 4D", () => {
  const board = setup([6,5,4,3], [3,2,2,1], [3,1,2,1], [5,3,1,1]);
  board.place([0,0,0,1], { player: 0, kind: "rook" });
  expect(exactEndgame(board, Infinity)).toBeUndefined();
  const partial = pick(board, 120);
  expect(partial.nodes).toBeLessThanOrEqual(120);
  expect(partial.forcedMateIn).toBeUndefined();
  prove(board, 17);
});

it("não consulta tabelas cúbicas para três peças em um retângulo ou com paredes", () => {
  const k = [1,1,2,3], q = [0,3,3,6], d = [0,0,0,0];
  const cube = setup([8,8,8,8], k, q, d);
  expect(exactEndgame(cube, Infinity)?.attacks).toBe(4);
  cube.place([2,2,2,2], { player: -1, kind: "wall" });
  expect(exactEndgame(cube, Infinity)).toBeUndefined();
  expect(exactEndgame(setup([8,8,8,7], k, q, d), Infinity)).toBeUndefined();
});
