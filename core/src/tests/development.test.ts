import { expect, it } from "vitest";
import { Board, equals, standard2D, type Position } from "../index";
import { defaultDevelopment, developmentPlan, type Development } from "../development";
import { centralSquares } from "../strategy";

function score(board: Board, mode: Development, from: Position, to: Position) {
  const plan = developmentPlan(board, centralSquares(board), mode)!;
  const move = board.legalMoves(from).find(m => equals(m.to, to))!;
  return plan(move, board.get(from)!);
}

it("valoriza o desenvolvimento do cavalo e conta as saídas da peça após o lance", () => {
  const board = standard2D();
  const snapshot = board.snapshot();
  const center = score(board, "atividade", [0, 1], [2, 2]);
  expect(center).toBeGreaterThan(score(board, "atividade", [0, 1], [2, 0]));
  expect(score(board, "mobilidade", [0, 1], [2, 2]))
    .toBeGreaterThan(score(board, "coordenacao", [0, 1], [2, 2]));
  expect(board.snapshot()).toEqual(snapshot);
});

it("a torre em 4D prefere cobrir o caminho do peão e evita bloquear a promoção", () => {
  const board = new Board({ dimensions: 4, sizes: [6, 6, 2, 2], numPlayers: 2, turnOrder: [0, 1],
    promotions: [5, 0].map(value => ({ axis: 0, value })) });
  board.place([0, 0, 0, 0], { player: 0, kind: "king" });
  board.place([5, 5, 1, 1], { player: 1, kind: "king" });
  board.place([3, 3, 0, 0], { player: 0, kind: "pawn" });
  const rook = [1, 1, 0, 0];
  board.place(rook, { player: 0, kind: "rook" });
  for (let i = 0; i < 6; i++) board.place([4, i, 1, 1], { player: 1, kind: "pawn" });
  const cover = [4, 1, 0, 0];
  expect(score(board, "peoes", rook, cover)).toBeGreaterThan(score(board, "peoes", rook, [2, 1, 0, 0]));
  board.move(rook, cover);
  board.setCurrentPlayer(0);
  expect(score(board, "peoes", cover, [4, 3, 0, 0])).toBeLessThan(0);
});

it("suspende o plano de desenvolvimento quando o rei aliado está em xeque", () => {
  const board = new Board({ dimensions: 2, sizes: [8, 8], numPlayers: 4, turnOrder: [0, 1, 2, 3],
    promotions: [7, 0, 7, 0].map(value => ({ axis: 0, value })), teams: [0, 1, 0, 1] });
  [[0, 0], [7, 0], [0, 7], [7, 7]].forEach((pos, player) => board.place(pos, { player, kind: "king" }));
  for (let i = 1; i < 7; i++) board.place([1, i], { player: 0, kind: "pawn" });
  const plan = () => developmentPlan(board, centralSquares(board), "coordenacao");
  expect(plan()).toBeDefined();
  board.place([4, 7], { player: 1, kind: "rook" });
  expect(plan()).toBeUndefined();
});

it("usa mobilidade por padrão no orçamento curto validado para o clássico", () => {
  const board = standard2D();
  expect(defaultDevelopment(board, 120)).toBe("mobilidade");
  expect(defaultDevelopment(board, 950)).toBeUndefined();
  expect(defaultDevelopment(standard2D(true), 120)).toBeUndefined();
  board.place([3, 3], { player: -1, kind: "wall" });
  expect(defaultDevelopment(board, 120)).toBeUndefined();
});
