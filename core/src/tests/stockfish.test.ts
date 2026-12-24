import { describe, expect, it } from "vitest";
import { standard2D } from "../presets";
import { defaultRules } from "../rules";
import { CLASSIC_PROMOTIONS, isClassicalStart, stockfishMove, stockfishPosition, supportsStockfishStart } from "../stockfish";
import type { HistoryMoveEntry } from "../types";

const rules = defaultRules();

describe("compatibilidade com o Stockfish", () => {
  it("exige formação, turnos e promoções clássicas", () => {
    const board = standard2D();
    expect(isClassicalStart(board.snapshot(), rules)).toBe(true);
    expect(supportsStockfishStart(board.snapshot(), rules)).toBe(false);
    board.setPromotionOptions([CLASSIC_PROMOTIONS, CLASSIC_PROMOTIONS]);
    expect(supportsStockfishStart(board.snapshot(), rules)).toBe(true);
    expect(supportsStockfishStart(board.snapshot(), { ...rules, victory: "score" })).toBe(false);
    board.setTurnOrder([1, 0]);
    expect(supportsStockfishStart(board.snapshot(), rules)).toBe(false);
    board.setTurnOrder([0, 1]);
    board.place([3, 3], { kind: "wall", player: -1 });
    expect(isClassicalStart(board.snapshot(), rules)).toBe(false);
    expect(supportsStockfishStart(board.snapshot(), rules)).toBe(false);
  });

  it("envia o histórico em UCI e reconhece roque e subpromoção", () => {
    const move = (from: number[], to: number[], promoted: HistoryMoveEntry["promoted"] = null): HistoryMoveEntry => ({
      type: "move", n: 1, from, to, player: 0, piece: promoted ?? "pawn",
      captured: null, promoted, checks: [], checkmate: null, points: 0, at: "",
    });
    expect(stockfishPosition([])).toBe("position startpos");
    expect(stockfishPosition([move([1, 4], [3, 4]), move([0, 4], [0, 6]), move([6, 0], [7, 0], "knight")]))
      .toBe("position startpos moves e2e4 e1g1 a7a8n");
    expect(stockfishMove("bestmove e1g1 ponder e8g8")).toEqual({ from: [0, 4], to: [0, 6], promotionKind: undefined });
    expect(stockfishMove("bestmove b2b1r")).toEqual({ from: [1, 1], to: [0, 1], promotionKind: "rook" });
    expect(stockfishMove("bestmove (none)")).toBeNull();
    expect(stockfishMove("bestmove e2e9")).toBeNull();
    expect(() => stockfishPosition([move([6, 0], [7, 0], "amazon")])).toThrow();
  });
});
