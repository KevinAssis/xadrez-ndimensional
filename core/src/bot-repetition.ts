import type { Board } from "./board";
import { posKey } from "./math";
import type { HistoryEntry } from "./types";

export const BOT_DUEL_HISTORY = 48;

/** Conta ocupações recentes com o mesmo jogador na vez. A busca usa
 * este histórico para escolher ataques, sem adjudicar empate. */
export function recentOccupancies(board: Board, history: readonly HistoryEntry[]) {
  if (board.numPlayers !== 2 || history.length < 3) return;
  const cells = new Map<string, string>();
  for (const [pos, piece] of board.iterPieces("players")) {
    cells.set(posKey(pos), `${piece.player}:${piece.kind}`);
  }
  const key = (player: number, occupancy = cells) =>
    JSON.stringify([player, [...occupancy].sort()]);
  const visits = new Map<string, number>();
  const current = key(board.currentPlayer);
  let turn = board.currentPlayer;
  for (let i = history.length - 1; i >= Math.max(0, history.length - BOT_DUEL_HISTORY); i--) {
    const move = history[i];
    if (move.type !== "move" || move.captured || move.promoted || move.castling ||
        move.removedPieces?.length || move.piece === "pawn" ||
        turn !== 1 - move.player) break;
    const from = posKey(move.from);
    const to = posKey(move.to);
    const piece = cells.get(to);
    if (cells.has(from) || piece !== `${move.player}:${move.piece}`) break;
    cells.delete(to);
    cells.set(from, piece);
    turn = move.player;
    const previous = key(turn);
    visits.set(previous, (visits.get(previous) ?? 0) + 1);
  }
  const repeated = visits.get(current) ?? 0;
  if (visits.size < 2) return;
  return (next: Board) => {
    const occupied = new Map<string, string>();
    for (const [pos, piece] of next.iterPieces("players")) {
      occupied.set(posKey(pos), `${piece.player}:${piece.kind}`);
    }
    const count = visits.get(key(next.currentPlayer, occupied)) ?? 0;
    // Uma visita isolada faz parte da exploração. É preciso voltar à
    // posição atual ou insistir em um mesmo destino.
    if (!count || (!repeated && count < 2)) return 0;
    return Math.min(1.8, 0.6 * count);
  };
}
