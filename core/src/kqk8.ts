import type { Board } from "./board";
import type { Move, Position } from "./types";
import { KQK8 } from "./kqk8-data";

// Índice da posição DEPOIS de um ataque. Zero = mate agora,
// 1..3 = ataques adicionais contra a melhor defesa, Infinity = há saída.
export function attacksRemaining(k: Position, q: Position, d: Position): number {
  const axes = d.map((x, i) => x < 4 ? x * 64 + k[i] * 8 + q[i]
    : (7 - x) * 64 + (7 - k[i]) * 8 + (7 - q[i]));
  axes.sort((a, b) => a - b);
  const key = axes.reduce((n, b) => n * 256 + b, 0) * 4;
  let low = 0, high = KQK8.length;
  while (low < high) {
    const mid = (low + high) >>> 1;
    if (KQK8[mid] < key) low = mid + 1;
    else high = mid;
  }
  const distance = KQK8[low] - key;
  return distance <= 3 ? distance : Infinity;
}

export function winningAttack(board: Board, k: Position, q: Position, d: Position) {
  // Todas as entradas da tabela têm D em ao menos uma face. A posição
  // de D não muda durante o ataque.
  if (d.every(x => x !== 0 && x !== 7)) return;
  let best: { move: Move; attacks: number } | undefined;
  for (const from of [q, k]) {
    for (const move of board.legalMoves(from)) {
      const attacks = 1 + attacksRemaining(from === k ? move.to : k, from === q ? move.to : q, d);
      if (attacks < (best?.attacks ?? Infinity)) best = { move, attacks };
      if (attacks === 1) return best;
    }
  }
  return best;
}

/** Duelo por último rei. Se a vitória depender de erro futuro, continue
 * buscando normalmente. O defensor escolhe uma fuga segura ou adia o mate. */
export function exactQueenEndgame(board: Board, deadline: number) {
  if (board.d !== 4 || board.sizes.some(n => n !== 8) || board.numPlayers !== 2 ||
      board.teams || board.duckChess || board.inertPlayers.size) return;
  let count = 0, queen: Position | undefined, attacker = -1;
  for (const [pos, piece] of board.iterPieces()) {
    if (++count > 3) return;
    if (piece.kind === "queen") { queen = pos; attacker = piece.player; }
  }
  if (count !== 3 || !queen) return;
  const k = board.kingPos(attacker), d = board.kingPos(1 - attacker);
  if (!k || !d) return;
  if (board.currentPlayer === attacker) return winningAttack(board, k, queen, d);

  const moves = board.legalMoves(d);
  const capture = moves.find(m => m.captures);
  if (capture) return { move: capture, attacks: 0 };
  const center = (pos: Position) => pos.reduce((n, x) => n + Math.min(x, 7-x), 0);
  moves.sort((a,b) => center(b.to) - center(a.to));
  let longest = 0, best: Move | undefined;
  for (const move of moves) {
    if (best && Date.now() >= deadline) break;
    const next = board.forkPosition();
    next.applyGeneratedMove(move);
    const win = winningAttack(next, k, queen, move.to);
    if (!win) return { move, attacks: 0 };
    if (win.attacks > longest) { longest = win.attacks; best = move; }
  }
  if (best) return { move: best, attacks: 0 };
}
