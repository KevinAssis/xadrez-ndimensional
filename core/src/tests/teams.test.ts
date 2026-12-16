import { expect, it } from "vitest";
import { Board, checkEnd, defaultRules, isInCheck, resolveGame, type EngineGame } from "../index";
import { chooseBotMove, defaultBotMs, isBotBudget, parseBotLevel, playBotMove } from "../bots";

function setup(duckChess = false): EngineGame {
  const board = new Board({
    dimensions: 2, sizes: [6, 6], numPlayers: 4, duckChess,
    turnOrder: [0, 1, 2, 3], teams: [0, 1, 0, 1],
    promotions: [5, 0, 5, 0].map(value => ({ axis: 0, value })),
  });
  return { board, rules: defaultRules(), scores: [0, 0, 0, 0], eliminated: [],
    history: [], result: null, scoreLog: [], lastMover: null, drawProposal: null,
    time: { flagged: [false, false, false, false] } };
}

it("rejeita times inválidos sem alterar a partida e preserva times por vaga", () => {
  const { board } = setup();
  for (const invalid of [[1, 1, 1, 1], [1, 2], [0, 0, 4, 3], [0, 0, 0.5, 1]]) {
    expect(() => board.setTeams(invalid)).toThrow();
  }
  board.setTurnOrder([1, 2, 0, 3]);
  const copy = Board.fromSnapshot(board.forkPosition().snapshot());
  expect(copy.teams).toEqual([0, 1, 0, 1]);
  copy.setTeams([0, 1, 2, 3]);
  expect(copy.allied(0, 2)).toBe(false);
  expect(board.allied(0, 2)).toBe(true);
  expect(Board.fromSnapshot({ ...board.snapshot(), teams: undefined }).teams).toBeUndefined();
});

it("aliados bloqueiam trajetórias sem dar xeque nem permitir capturas", () => {
  const { board } = setup();
  board.place([0, 0], { kind: "rook", player: 0 });
  board.place([0, 2], { kind: "king", player: 2 });
  board.place([0, 4], { kind: "king", player: 1 });
  expect(isInCheck(board, 2)).toBe(false);
  expect(isInCheck(board, 1)).toBe(false);
  expect(() => board.move([0, 0], [0, 2])).toThrow();
  expect(() => board.move([0, 0], [0, 4])).toThrow();
  expect(() => board.move([0, 2], [0, 1])).toThrow();
});

it("não permite en passant contra aliado", () => {
  const { board } = setup();
  board.setTeams([0, 0, 1, 1]);
  board.place([1, 2], { kind: "pawn", player: 0 });
  board.place([3, 1], { kind: "pawn", player: 1 });
  board.move([1, 2], [3, 2]);
  board.setCurrentPlayer(1);
  expect(board.enPassant).toBeTruthy();
  expect(board.legalMoves([3, 1]).some(m => m.enPassant)).toBe(false);
  board.setTeams([0, 1, 0, 1]);
  expect(board.legalMoves([3, 1]).some(m => m.enPassant)).toBe(true);
});

it("ao descobrir ataque contra o próprio time o jogador não pontua", () => {
  const game = setup();
  const { board } = game;
  board.place([0, 0], { kind: "king", player: 0 });
  board.place([0, 4], { kind: "king", player: 2 });
  board.place([5, 5], { kind: "king", player: 1 });
  board.place([5, 4], { kind: "rook", player: 1 });
  board.place([2, 4], { kind: "rook", player: 0 });
  playBotMove(game, { from: [2, 4], to: [2, 1] });
  expect(isInCheck(board, 2)).toBe(true);
  expect(game.history[0]).toMatchObject({ checks: [], points: 0 });
});

it("atribui o mate ao atacante quando o último jogador era aliado da vítima", () => {
  const game = setup();
  const { board } = game;
  board.place([0, 0], { kind: "king", player: 0 });
  board.place([0, 3], { kind: "rook", player: 1 });
  board.place([1, 3], { kind: "rook", player: 1 });
  board.place([5, 5], { kind: "king", player: 1 });
  board.place([5, 0], { kind: "king", player: 2 });
  game.lastMover = 2;
  resolveGame(game);
  expect(game.eliminated).toContain(0);
  expect(game.scores[1]).toBe(game.rules.scoring.checkmate);
  expect(game.scores[2]).toBe(0);
  expect(game.result).toBeNull();
});

it.each([false, true])("dois reis aliados vencem após a última captura, Pato %s", duck => {
  const game = setup(duck);
  const { board } = game;
  board.place([0, 0], { kind: "king", player: 0 });
  board.place([0, 4], { kind: "king", player: 2 });
  board.place([5, 5], { kind: "king", player: 1 });
  board.place([2, 5], { kind: "rook", player: 0 });
  game.eliminated.push(3);
  expect(board.requiresDuckPlacement([2, 5], [5, 5])).toBe(false);
  playBotMove(game, { from: [2, 5], to: [5, 5] });
  expect(game.result).toMatchObject({ type: duck ? "duck" : "checkmate", winner: 0 });
  expect(game.history).toHaveLength(2);
});

it("soma pontos de aliados eliminados e empata por totais iguais", () => {
  const game = setup();
  game.rules.victory = "score";
  game.scores = [4, 10, 7, 0];
  game.eliminated = [2];
  expect(checkEnd(game)).toMatchObject({ type: "score", winner: 0 });
  game.result = null;
  game.scores[3] = 1;
  expect(checkEnd(game)).toMatchObject({ type: "score", winner: null });
});

it.each(["tatico", "estrategista", "mestre"] as const)("o bot %s bloqueia a captura iminente do rei aliado", level => {
  const game = setup();
  const { board } = game;
  board.place([0, 0], { kind: "king", player: 0 });
  board.place([0, 4], { kind: "king", player: 2 });
  board.place([5, 5], { kind: "king", player: 1 });
  board.place([5, 4], { kind: "rook", player: 1 });
  board.place([2, 1], { kind: "rook", player: 0 });
  board.place([4, 1], { kind: "pawn", player: 1 });
  expect(isInCheck(board, 2)).toBe(true);
  const { move } = chooseBotMove({ ...game, board: board.snapshot() }, level,
    { maxNodes: 120, maxMs: Infinity, random: () => 0 });
  expect(move).toMatchObject({ from: [2, 1], to: [2, 4] });
  playBotMove(game, move!);
  expect(isInCheck(board, 2)).toBe(false);
});

it("reconhece níveis numéricos e antigos e valida o tempo por bot", () => {
  const levels = ["aleatorio", "capturador", "tatico", "estrategista", "mestre"] as const;
  expect(levels.map((_, i) => parseBotLevel(i + 1))).toEqual(levels);
  expect(levels.map(parseBotLevel)).toEqual(levels);
  expect(levels.map(defaultBotMs)).toEqual([100, 250, 650, 10000, 10000]);
  expect([0, 6, 2.5, "invalido"].map(parseBotLevel).every(level => !level)).toBe(true);
  expect([100, 250, 1050, 60000].every(isBotBudget)).toBe(true);
  expect([0, 99, 101, 60001, "100"].some(isBotBudget)).toBe(false);
});

it("no modo sem rei a disputa continua até o time perder sua última peça", () => {
  const game = setup();
  game.rules.victory = "score";
  game.rules.kingless = "continue";
  game.board.place([0, 0], { player: 0, kind: "king" });
  game.board.place([0, 5], { player: 2, kind: "king" });
  game.board.place([4, 5], { player: 1, kind: "rook" });
  game.scores = [3, 2, 1, 5];
  expect(checkEnd(game)).toBeNull();
  game.board.take([4, 5]);
  expect(checkEnd(game)).toMatchObject({ type: "score", winner: 1 });
});

it("atualiza o índice de cada exército após captura, remoção e recolocação", () => {
  const { board } = setup();
  board.place([0, 0], { kind: "rook", player: 0 });
  board.place([0, 3], { kind: "bishop", player: 1 });
  board.place([2, 5], { kind: "king", player: 2 });
  expect([...board.iterPieces(1)]).toHaveLength(1);
  const copy = board.forkPosition();
  board.move([0, 0], [0, 3]);
  expect([...board.iterPieces(1)]).toHaveLength(0);
  expect([...board.iterPieces(0)][0][0]).toEqual([0, 3]);
  expect(board.kingPos(2)).toEqual([2, 5]);
  const king = board.take([2, 5])!;
  expect(board.kingPos(2)).toBeNull();
  board.place([3, 5], king);
  expect(board.kingPos(2)).toEqual([3, 5]);
  expect(copy.kingPos(2)).toEqual([2, 5]);
  expect([...copy.iterPieces(1)]).toHaveLength(1);
});
