import type { BotMove } from "./bots";
import { standard2D } from "./presets";
import type { GameRules } from "./rules";
import type { BoardSnapshot, HistoryEntry, Position } from "./types";

const files = "abcdefgh";
const promotions = { q: "queen", r: "rook", b: "bishop", n: "knight" } as const;
export const CLASSIC_PROMOTIONS = Object.values(promotions);
export const STOCKFISH_SETUP_ERROR =
  "Stockfish requer a formação clássica 8×8, dois jogadores e promoção a dama, torre, bispo ou cavalo.";

const initialCells = Object.entries(standard2D().snapshot().cells);

export function isClassicalStart(board: BoardSnapshot, rules: GameRules): boolean {
  return board.d === 2 && board.numPlayers === 2 && board.sizes.every(size => size === 8) &&
    !board.duckChess && !board.teams && rules.victory === "lastKing" &&
    board.turnOrder[0] === 0 && board.turnOrder[1] === 1 &&
    board.promotions[0]?.axis === 0 && board.promotions[0].value === 7 &&
    board.promotions[1]?.axis === 0 && board.promotions[1].value === 0 &&
    Object.keys(board.cells).length === initialCells.length &&
    initialCells.every(([key, piece]) => board.cells[key]?.kind === piece.kind && board.cells[key].player === piece.player);
}

export function supportsStockfishStart(board: BoardSnapshot, rules: GameRules): boolean {
  return isClassicalStart(board, rules) && board.promotionOptions.length === 2 &&
    board.promotionOptions.every(options => options.length === CLASSIC_PROMOTIONS.length &&
      CLASSIC_PROMOTIONS.every(kind => options.includes(kind)));
}

function square(pos: Position): string {
  return files[pos[1]] + (pos[0] + 1);
}

function position(square: string): Position {
  return [Number(square[1]) - 1, files.indexOf(square[0])];
}

export function stockfishPosition(history: readonly HistoryEntry[]): string {
  const moves = history.flatMap(entry => {
    if (entry.type !== "move") return [];
    const promoted = entry.promoted;
    const suffix = promoted ? Object.entries(promotions).find(([, kind]) => promoted === kind)?.[0] : "";
    if (suffix === undefined) throw new Error(STOCKFISH_SETUP_ERROR);
    return [square(entry.from) + square(entry.to) + suffix];
  });
  return moves.length ? "position startpos moves " + moves.join(" ") : "position startpos";
}

export function stockfishMove(line: string): BotMove | null {
  const uci = /^bestmove ([a-h][1-8][a-h][1-8][qrbn]?)(?:\s|$)/.exec(line)?.[1];
  if (!uci) return null;
  return {
    from: position(uci.slice(0, 2)),
    to: position(uci.slice(2, 4)),
    promotionKind: promotions[uci[4] as keyof typeof promotions],
  };
}
