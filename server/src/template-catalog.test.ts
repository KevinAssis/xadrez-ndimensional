import assert from "node:assert/strict";
import { test } from "node:test";
import { Board } from "../../core/src/board";
import { legalMovesFor } from "../../core/src/moves";
import { random2D } from "../../core/src/presets";
import { VARIANT_KINDS } from "../../core/src/piece-catalog";
import { isSquareAttacked, kingUnderAttack } from "../../core/src/rules";
import { COMPACT_4D_ID, makeTemplateCatalog } from "./template-catalog";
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
    if (order.some((axis, target) => sizes[axis] !== sizes[target])) continue;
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

for (const model of catalog.filter(model => !model.preset)) test(model.name, () => {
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
    if (model.d === 2 || model.id === COMPACT_4D_ID || model.sizes?.[0] === 9) {
      for (const [target, piece] of board.iterPieces()) {
        if (piece.player >= 0 && !board.allied(slot, piece.player)) {
          assert.equal(isSquareAttacked(board, target, slot), false, `ameaça inicial em ${target}`);
        }
      }
    }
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

for (const { preset, name, sizes } of catalog) {
  if (!preset) continue;
  test(`${name} sorteia exércitos equivalentes sem ameaças iniciais`, () => {
    let seed = 960;
    const random = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32;
    const formations = new Set<string>();
    const kinds = new Set<string>();
    let pawnsInRear = false;
    for (let i = 0; i < (preset === "chess960" ? 200 : 4096); i++) {
      const board = random2D(preset, false, random);
      assert.deepEqual(board.sizes, sizes);
      const army = [...board.iterPieces(0)];
      const walls = [...board.iterPieces()].filter(([, piece]) => piece.kind === "wall").length;
      if (walls) connected(board, board.kingPos(0)!, board.sizes[0] * board.sizes[1] - walls);
      assert.equal(army.filter(([, piece]) => piece.kind === "pawn").length, 8);
      assert.equal(army.filter(([, piece]) => piece.kind === "king").length, 1);
      const kingFile = board.kingPos(0)![1];
      if (preset !== "chess960-pawns") {
        const rooks = army.filter(([, piece]) => piece.kind === "rook").map(([[, file]]) => file);
        const bishops = army.filter(([, piece]) => piece.kind === "bishop").map(([[, file]]) => file);
        assert(rooks[0] < kingFile && kingFile < rooks[1]);
        assert.notEqual(bishops[0] % 2, bishops[1] % 2);
      }
      for (const [[row, file], piece] of army) {
        kinds.add(piece.kind);
        assert.equal(board.get([board.sizes[0] - 1 - row, file])?.kind, piece.kind);
        assert.equal(isSquareAttacked(board, [row, file], 1), false);
        if (piece.kind === "pawn" && row === 0) pawnsInRear = true;
      }
      formations.add(army.map(([pos, piece]) => `${pos}:${piece.kind}`).join(";"));
    }
    assert(formations.size > 100);
    assert.equal(pawnsInRear, preset === "chess960-pawns");
    if (preset !== "chess960") assert.deepEqual(VARIANT_KINDS.filter(kind => !kinds.has(kind)), []);
  });
}
