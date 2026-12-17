import type { Board } from "./board";
import { attackAfterMove } from "./moves";
import { isSquareAttacked } from "./rules";
import type { PieceKind } from "./types";

/** Maior ganho imediato que o próximo adversário tem com uma promoção.
 * Uma casa atacada recebe desconto, pois o ataque pode não ser uma captura legal. */
export function nextPromotionThreat(board: Board, root: number, value: (kind: PieceKind) => number): number {
  const player = board.currentPlayer;
  const plane = board.promotions[player];
  if (!plane || board.allied(root, player)) return 0;
  const gain = Math.max(...board.promotionOptions[player].map(value)) - value("pawn");
  let threat = 0;
  for (const [from, piece] of board.iterPieces(player)) {
    if (piece.kind !== "pawn") continue;
    const distance = Math.abs(plane.value - from[plane.axis]);
    if (distance > 2) continue;
    if (distance === 2) {
      if (board.pawnMeta(from)?.firstMoveUsed !== false) continue;
      const goal = [...from];
      goal[plane.axis] = plane.value;
      const middle = [...from];
      middle[plane.axis] = (from[plane.axis] + plane.value) / 2;
      if (board.get(goal) || board.get(middle)) continue;
    }
    for (const move of board.legalMoves(from, true)) {
      if (move.to[plane.axis] !== plane.value) continue;
      const captured = board.get(move.to);
      const loss = captured && board.allied(root, captured.player) ? value(captured.kind) : 0;
      const exposed = isSquareAttacked(board, move.to, root, attackAfterMove(board, piece, move));
      threat = Math.max(threat, (exposed ? 0.2 : 0.55) * gain + loss);
    }
  }
  return threat;
}
