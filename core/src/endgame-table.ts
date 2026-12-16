import type { Board } from "./board";
import type { Move, PieceKind, Position } from "./types";
import { ENDGAMES } from "./endgame-data";

type Table = typeof ENDGAMES[number];
const decoded = new Map<Table, Map<number, number>>();

// Só expanda a tabela usada pela partida. Uma entrada representa a posição
// DEPOIS do ataque. O valor é o número de ataques adicionais até o mate.
export function entries(table: Table): ReadonlyMap<number, number> {
  let data = decoded.get(table);
  if (!data) {
    data = new Map();
    let entry = 0;
    for (const delta of table.deltas.split(".")) {
      entry += parseInt(delta, 36);
      data.set(Math.floor(entry / table.scale), entry % table.scale);
    }
    decoded.set(table, data);
  }
  return data;
}

export function tableFor(board: Board, kind: PieceKind) {
  return ENDGAMES.find(t => t.kind === kind && t.dimensions === board.d && board.sizes.every(n => n === t.side));
}

export function attacksRemaining(table: Table, k: Position, q: Position, d: Position): number {
  const last = table.side - 1;
  const axes = d.map((x, i) => 2*x <= last ? x * 64 + k[i] * 8 + q[i]
    : (last - x) * 64 + (last - k[i]) * 8 + last - q[i]);
  axes.sort((a, b) => a - b);
  const key = axes.reduce((n, b) => n * 256 + b, 0);
  return entries(table).get(key) ?? Infinity;
}

export function winningAttack(board: Board, table: Table, k: Position, q: Position, d: Position) {
  // Só as duas tabelas de dama 4D exigem uma face. A amazona pode
  // iniciar uma sequência forçada com o rei defensor ainda no interior.
  if (table.kind === "queen" && table.dimensions === 4 && d.every(x => x > 0 && x < table.side-1)) return;
  let best: { move: Move; attacks: number } | undefined;
  for (const from of [q, k]) {
    for (const move of board.legalMoves(from)) {
      const attacks = 1 + attacksRemaining(table, from === k ? move.to : k, from === q ? move.to : q, d);
      if (attacks < (best?.attacks ?? Infinity)) best = { move, attacks };
      if (attacks === 1) return best;
    }
  }
  return best;
}

export function tablePosition(board: Board) {
  if (board.numPlayers !== 2 || board.teams || board.duckChess || board.inertPlayers.size) return;
  let count = 0, q: Position | undefined, attacker = -1;
  for (const [pos, piece] of board.iterPieces()) {
    if (++count > 3) return;
    if (piece.kind === "queen" || piece.kind === "amazon") { q = pos; attacker = piece.player; }
  }
  if (count !== 3 || !q) return;
  const table = tableFor(board, board.get(q)!.kind);
  const k = board.kingPos(attacker), d = board.kingPos(1 - attacker);
  if (table && k && d) return { table, k, q, d, attacker };
}

/** Duelo por último rei. Se a vitória depender de erro futuro, continue
 * buscando normalmente. O defensor escolhe uma fuga segura ou adia o mate. */
export function exactEndgame(board: Board, deadline: number) {
  const position = tablePosition(board);
  if (!position) return;
  const { table, k, q, d, attacker } = position;
  if (board.currentPlayer === attacker) return winningAttack(board, table, k, q, d);

  const moves = board.legalMoves(d);
  const capture = moves.find(m => m.captures);
  if (capture) return { move: capture, attacks: 0 };
  const center = (pos: Position) => pos.reduce((n, x) => n + Math.min(x, table.side-1-x), 0);
  moves.sort((a,b) => center(b.to) - center(a.to));
  let longest = 0, best: Move | undefined;
  for (const move of moves) {
    if (best && Date.now() >= deadline) break;
    const next = board.forkPosition();
    next.applyGeneratedMove(move);
    const win = winningAttack(next, table, k, q, move.to);
    if (!win) return { move, attacks: 0 };
    if (win.attacks > longest) { longest = win.attacks; best = move; }
  }
  if (best) return { move: best, attacks: 0 };
}
