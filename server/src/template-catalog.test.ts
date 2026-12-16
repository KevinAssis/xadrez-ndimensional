import assert from "node:assert/strict";
import { test } from "node:test";
import { Board } from "../../core/src/board";
import { legalMovesFor } from "../../core/src/moves";
import { kingUnderAttack } from "../../core/src/rules";
import { makeTemplateCatalog } from "./template-catalog";
import type { TemplateRecord } from "./types";

const catalog = makeTemplateCatalog("admin", "2026-01-01T00:00:00.000Z");

function permutations(axes: number[]): number[][] {
  if (!axes.length) return [[]];
  return axes.flatMap(axis => permutations(axes.filter(a => a !== axis)).map(rest => [axis, ...rest]));
}

function symmetricPlayers(model: TemplateRecord, board: Board): Set<number> {
  const { d, sizes, turnOrder, promotions } = board;
  const kings = new Map(turnOrder.map(slot => [board.kingPos(slot)!.join(), slot]));
  const equivalent = new Set<number>();
  const pieces = [...model.pieces].sort((a, b) => b.player - a.player);
  for (const order of permutations(sizes.map((_, axis) => axis))) {
    for (let flips = 0; flips < 2 ** d; flips++) {
      const transform = (position: readonly number[]) => order.map((axis, target) =>
        flips & (1 << target) ? sizes[target] - 1 - position[axis] : position[axis]);
      const slots = turnOrder.map(slot => kings.get(transform(board.kingPos(slot)!).join()));
      const validSlots = slots.every((target, origin) => {
        if (target === undefined || (model.teams && model.teams.some((team, other) =>
          (team === model.teams![origin]) !== (model.teams![slots[other]!] === model.teams![target])))) return false;
        const from = promotions[origin]!;
        const axis = order.indexOf(from.axis);
        const value = flips & (1 << axis) ? sizes[axis] - 1 - from.value : from.value;
        return promotions[target]?.axis === axis && promotions[target]?.value === value;
      });
      if (validSlots && pieces.every(piece => {
        const image = board.get(transform(piece.position));
        return image?.kind === piece.kind && image.player === (piece.player < 0 ? -1 : slots[piece.player]);
      })) equivalent.add(slots[0]!);
      if (equivalent.size === turnOrder.length) return equivalent;
    }
  }
  return equivalent;
}

function connected(board: Board, start: readonly number[], expected: number) {
  const visited = new Map([[start.join(), start]]);
  for (const position of visited.values()) {
    for (let axis = 0; axis < board.d; axis++) {
      for (const step of [-1, 1]) {
        const next = [...position];
        next[axis] += step;
        if (board.isInside(next) && board.get(next)?.kind !== "wall") visited.set(next.join(), next);
      }
    }
  }
  assert.equal(visited.size, expected, "casas isoladas pelas paredes");
}

for (const model of catalog) test(model.name, () => {
  const turnOrder = Array.from({ length: model.numPlayers! }, (_, slot) => slot);
  const board = new Board({
    dimensions: model.d!, sizes: model.sizes!, numPlayers: model.numPlayers!,
    promotions: model.promotions!, teams: model.teams, turnOrder,
  });
  for (const { position, kind, player } of model.pieces) {
    assert.equal(board.get(position), null, `sobreposição em ${position}`);
    board.place(position, { kind, player });
  }
  const walls = model.pieces.filter(piece => piece.kind === "wall").length;
  connected(board, board.kingPos(0)!, model.sizes!.reduce((product, side) => product * side, 1) - walls);
  assert.equal(symmetricPlayers(model, board).size, turnOrder.length);
  if (model.teams) {
    assert.deepEqual(model.teams, turnOrder.map(slot => slot % 2));
  }

  for (const slot of turnOrder) {
    board.setCurrentPlayer(slot);
    const army = [...board.iterPieces(slot)];
    if (board.d >= 3) {
      const kinds = new Set(army.map(([, piece]) => piece.kind));
      for (const kind of ["king", "queen", "rook", "bishop", "knight", "pawn", "unicorn"] as const) {
        assert(kinds.has(kind), `falta ${kind} para a vaga ${slot + 1}`);
      }
      if (board.d === 4) assert(kinds.has("balloon"), `falta balão para a vaga ${slot + 1}`);
      assert(army.some(([position, piece]) => piece.kind !== "pawn" && legalMovesFor(board, position, "first").length > 0),
        `sem lance inicial de peça para a vaga ${slot + 1}`);
    }
    const kings = army.filter(([, piece]) => piece.kind === "king");
    assert.equal(kings.length, 1);
    assert.equal(kingUnderAttack(board, slot, kings[0][0]), false);
    const { axis, value } = board.promotions[slot]!;
    const pawns = army.filter(([, piece]) => piece.kind === "pawn");
    assert(pawns.some(([start]) => {
      if (!legalMovesFor(board, start).some(move => !move.captures)) return false;
      const position = [...start];
      const step = Math.sign(value - position[axis]);
      while (position[axis] !== value) {
        position[axis] += step;
        if (board.get(position)?.kind === "wall") return false;
      }
      return true;
    }), `sem rota de promoção para a vaga ${slot + 1}`);
  }
});
