import { expect, it } from "vitest";
import { Board, equals, NO_PLAYER, type Position } from "../index";
import { stylePlan } from "../bot-style";
import { structurePlan, type Structure } from "../pawn-structure";

function bonus(board: Board, mode: Structure, from: Position, to: Position) {
  const move = board.legalMoves(from).find(m => equals(m.to, to));
  expect(move).toBeDefined();
  return structurePlan(board, mode)?.(move!, board.get(from)!) ?? 0;
}

it("descarta um posto que um peão em outro eixo pode contestar, salvo com parede", () => {
  const board = new Board({ dimensions: 4, sizes: [7, 7, 3, 3], numPlayers: 2, turnOrder: [0, 1],
    promotions: [{ axis: 0, value: 6 }, { axis: 1, value: 0 }] });
  board.place([0, 0, 0, 0], { player: 0, kind: "king" });
  board.place([6, 6, 2, 2], { player: 1, kind: "king" });
  board.place([2, 2, 0, 0], { player: 0, kind: "pawn" });
  board.place([1, 3, 0, 1], { player: 0, kind: "knight" });
  const post = () => bonus(board, "postos", [1, 3, 0, 1], [3, 3, 1, 1]);
  expect(post()).toBeGreaterThan(0);
  const knight = board.legalMoves([1, 3, 0, 1]).find(m => equals(m.to, [3, 3, 1, 1]))!;
  expect(stylePlan(board, "posicional")!(knight, board.get(knight.from)!)).toBeGreaterThan(0);
  board.place([4, 6, 2, 2], { player: 1, kind: "pawn" });
  expect(post()).toBe(0);
  board.place([4, 5, 2, 2], { player: NO_PLAYER, kind: "wall" });
  expect(post()).toBeGreaterThan(0);
});

it("só bonifica a ruptura contra uma cadeia se o avanço sob ataque tiver apoio", () => {
  const board = new Board({ dimensions: 2, sizes: [8, 8], numPlayers: 2, turnOrder: [0, 1],
    promotions: [7, 0].map(value => ({ axis: 0, value })) });
  board.place([0, 0], { player: 0, kind: "king" });
  board.place([7, 7], { player: 1, kind: "king" });
  board.place([3, 1], { player: 0, kind: "pawn" });
  board.place([5, 2], { player: 1, kind: "pawn" });
  board.place([4, 3], { player: 1, kind: "pawn" });
  const push = () => bonus(board, "ruptura", [3, 1], [4, 1]);
  expect(push()).toBe(0);
  board.place([3, 0], { player: 0, kind: "pawn" });
  expect(push()).toBeGreaterThan(0);
  board.take([4, 3]);
  expect(push()).toBe(0);
});

it("coordena a torre com o peão de um aliado em 3D e reconhece uma interceptação lateral", () => {
  const board = new Board({ dimensions: 3, sizes: [7, 7, 2], numPlayers: 4, teams: [0, 1, 0, 1],
    turnOrder: [0, 1, 2, 3], promotions: [6, 0, 6, 0].map((value, p) => ({ axis: p % 2, value })) });
  [[0, 0, 0], [6, 6, 0], [0, 6, 1], [6, 0, 1]].forEach((pos, player) => board.place(pos, { player, kind: "king" }));
  board.place([1, 1, 0], { player: 0, kind: "rook" });
  board.place([3, 3, 0], { player: 2, kind: "pawn" });
  const help = () => bonus(board, "apoio", [1, 1, 0], [4, 1, 0]);
  expect(help()).toBeGreaterThan(0);
  board.place([5, 5, 1], { player: 1, kind: "pawn" });
  expect(help()).toBe(0);
});

it("interrompe um ataque antes da vez do aliado e respeita a ordem dos turnos", () => {
  const board = new Board({ dimensions: 2, sizes: [8, 8], numPlayers: 4, teams: [0, 1, 0, 1],
    turnOrder: [0, 1, 2, 3], promotions: [7, 0, 7, 0].map(value => ({ axis: 0, value })) });
  [[0, 0], [7, 1], [0, 7], [7, 7]].forEach((pos, player) => board.place(pos, { player, kind: "king" }));
  board.place([1, 3], { player: 2, kind: "knight" });
  board.place([6, 3], { player: 1, kind: "rook" });
  board.place([3, 0], { player: 0, kind: "rook" });
  const block = () => bonus(board, "parceria", [3, 0], [3, 3]);
  expect(block()).toBeGreaterThan(0);
  const defense = board.legalMoves([3, 0]).find(m => equals(m.to, [3, 3]))!;
  expect(stylePlan(board, "cooperativo")!(defense, board.get(defense.from)!)).toBeGreaterThan(0);
  board.setTurnOrder([0, 2, 1, 3]);
  expect(block()).toBe(0);
});

it("distingue dar xeque e resgatar uma peça atacada, suspendendo estilos em xeque", () => {
  const board = new Board({ dimensions: 2, sizes: [8, 8], numPlayers: 2, turnOrder: [0, 1],
    promotions: [null, null] });
  board.place([0, 0], { player: 0, kind: "king" });
  board.place([7, 7], { player: 1, kind: "king" });
  board.place([1, 3], { player: 0, kind: "knight" });
  board.place([6, 3], { player: 1, kind: "rook" });
  board.place([2, 1], { player: 0, kind: "rook" });
  const attack = stylePlan(board, "agressivo")!;
  const defend = stylePlan(board, "defensivo")!;
  const check = board.legalMoves([2, 1]).find(m => equals(m.to, [7, 1]))!;
  const block = board.legalMoves([2, 1]).find(m => equals(m.to, [2, 3]))!;
  const rook = board.get(check.from)!;
  expect(attack(check, rook)).toBeGreaterThan(attack(block, rook));
  expect(defend(block, rook)).toBeGreaterThan(defend(check, rook));
  board.place([7, 0], { player: 1, kind: "rook" });
  expect(stylePlan(board, "agressivo")).toBeUndefined();
});
