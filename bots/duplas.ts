import { Board } from "../core/src/index";

export function pairs(d: number, frontal = false) {
  const board = new Board({
    dimensions: d, sizes: [6, 6, 2, 2].slice(0, d), numPlayers: 4,
    turnOrder: [0, 1, 2, 3], teams: [0, 1, 0, 1],
    promotions: [5, 0, 5, 0].map(value => ({ axis: 0, value })),
    promotionOptions: Array.from({ length: 4 }, () => ["queen", "knight"] as const),
  });
  for (let p = 0; p < 4; p++) {
    const row = p % 2 ? 5 : 0;
    const col = p < 2 ? 0 : 5;
    const pos = (x: number, y: number) => [x, y, +(p >= 2), frontal ? +(p >= 2) : p % 2].slice(0, d);
    board.place(pos(row, col), { player: p, kind: "king" });
    board.place(pos(row, col ? 4 : 1), { player: p, kind: "rook" });
    board.place(pos(row ? 4 : 1, frontal ? (col ? 4 : 1) : col), { player: p, kind: "pawn" });
  }
  return board;
}

/** Cadeias de peões formadas por parceiros, com os dois times espelhados. */
export function pawnChains(d: 3 | 4) {
  const board = new Board({ dimensions: d, sizes: [8, 6, 2, 2].slice(0, d), numPlayers: 4,
    turnOrder: [0, 1, 2, 3], teams: [0, 1, 0, 1],
    promotions: [7, 0, 7, 0].map(value => ({ axis: 0, value })),
    promotionOptions: Array.from({ length: 4 }, () => ["queen", "knight"] as const),
  });
  for (let player = 0; player < 4; player++) {
    const pos = (x: number, y: number) => [player % 2 ? 7 - x : x, player >= 2 ? 5 - y : y, +(player >= 2), player % 2].slice(0, d);
    board.place(pos(0, 0), { player, kind: "king" });
    board.place(pos(0, 1), { player, kind: "rook" });
    board.place(pos(1, 0), { player, kind: "knight" });
    board.place(pos(2, 1), { player, kind: "pawn" });
    board.place(pos(player >= 2 ? 3 : 2, 2), { player, kind: "pawn" });
    board.place(pos(1, 3), { player, kind: "pawn" });
  }
  return board;
}
