import type { Board } from "./board";
import { equals, posKey } from "./math";
import { attackAfterMove } from "./moves";
import { kingUnderAttack, pieceAttacks, playersInCheck } from "./rules";
import type { Move, Piece, Position } from "./types";

export type Development = "atividade" | "peoes" | "coordenacao" | "mobilidade";

// A validação com lados alternados favoreceu a mobilidade neste orçamento.
export function defaultDevelopment(board: Board, nodes: number): Development | undefined {
  if (nodes !== 120 || board.d !== 2 || board.numPlayers !== 2 || board.duckChess ||
      board.sizes.some(n => n !== 8) ||
      !board.promotions.every((plane, i) => plane?.axis === 0 && plane.value === (i ? 0 : 7))) return;
  for (const [, p] of board.iterPieces()) {
    if (!["king", "queen", "rook", "bishop", "knight", "pawn"].includes(p.kind)) return;
  }
  return "mobilidade";
}

interface Target {
  pos: Position;
  center: boolean;
  pawn: number;
  lane: number;
}

// Compare o controle das casas disputadas na raiz. O custo depende do
// número de peças e alvos, independentemente do volume total do tabuleiro.
export function developmentPlan(board: Board, centers: Position[], mode: Development) {
  const player = board.currentPlayer;
  const pieces = [...board.iterPieces()].filter(([, p]) => p.player >= 0 && !board.inertPlayers.has(p.player));
  if (pieces.length < 10 || pieces.length > 64 ||
      playersInCheck(board).some(p => board.allied(player, p))) return;
  const targets = new Map<string, Target>();
  function target(pos: Position) {
    const key = posKey(pos);
    let entry = targets.get(key);
    if (!entry) {
      entry = { pos, center: false, pawn: 0, lane: 0 };
      targets.set(key, entry);
    }
    return entry;
  }
  for (const pos of centers) {
    if ((board.get(pos)?.player ?? 0) >= 0) target(pos).center = true;
  }
  for (const [pos, p] of pieces) {
    const plane = board.promotions[p.player];
    if (p.kind !== "pawn" || !plane) continue;
    const left = plane.value - pos[plane.axis];
    const next = pos.map((x, i) => i === plane.axis ? x + Math.sign(left) : x);
    if ((board.get(next)?.player ?? 0) < 0) continue;
    const ally = board.allied(player, p.player);
    const urgency = 1 / Math.abs(left);
    if (ally) {
      target(pos).pawn = urgency;
      const square = target(next);
      square.lane = Math.max(square.lane, urgency);
    } else target(next);
  }

  const focus = [...targets.values()].sort((a, b) =>
    (b.lane + b.pawn + Number(b.center)) - (a.lane + a.pawn + Number(a.center))).slice(0, 32);
  const active = new Set<Piece>();
  function coverage(pos: Position, move?: Move, moved?: Piece, after?: ReturnType<typeof attackAfterMove>) {
    let allies = 0, enemies = 0;
    for (const [from, p] of pieces) {
      const origin = p === moved && move ? move.to : from;
      if (!pieceAttacks(board, p, origin, pos, after)) continue;
      if (board.allied(player, p.player)) {
        allies++;
        if (!move) active.add(p);
      } else enemies++;
    }
    return { allies, enemies };
  }
  const mobility = new Map<Piece, number>();
  const squares = focus.map(t => ({ ...t, before: coverage(t.pos) }));
  return (move: Move, piece: Piece) => {
    if (move.captures || move.castling || piece.kind === "king") return 0;
    const after = attackAfterMove(board, piece, move);
    let space = 0, escort = 0;
    for (const { pos, center, before, pawn, lane } of squares) {
      const { allies, enemies } = coverage(pos, move, piece, after);
      // Diferencie ganhar uma casa livre, disputar uma casa e perder uma linha.
      const gain = Math.sign(allies - enemies) - Math.sign(before.allies - before.enemies);
      space += gain * (center ? 0.05 : 0.02);
      if (!equals(move.from, pos)) {
        const support = Number(allies > 0) - Number(before.allies > 0);
        escort += (pawn + lane) * (0.16 * support + 0.08 * gain);
      }
      if (lane && piece.kind !== "pawn") {
        if (equals(move.from, pos)) escort += 0.22 * lane;
        if (equals(move.to, pos)) escort -= 0.22 * lane;
      }
    }
    if (piece.kind === "pawn" && mode !== "atividade") {
      // No avanço duplo o destino pode estar além da primeira casa do corredor.
      const { allies, enemies } = coverage(move.to, move, piece, after);
      if (enemies && !allies) escort -= 0.30;
      else if (allies && allies >= enemies) escort += 0.06;
    }
    if (!active.has(piece) && space > 0 && piece.kind !== "pawn") space += 0.08;
    if (mode === "mobilidade" && piece.kind !== "pawn" && !kingUnderAttack(board, player, move.to, after)) {
      // Conte saídas legais da peça, inclusive quando um bloqueio ou uma
      // cravada impede que ela aproveite uma linha geometricamente aberta.
      const before = mobility.get(piece) ?? board.legalMoves(move.from).length;
      mobility.set(piece, before);
      const next = board.forkPosition();
      next.applyGeneratedMove(move);
      next.setCurrentPlayer(player);
      const exits = next.legalMoves(move.to).length;
      space += 0.24 * (exits - before) / (exits + before);
    }
    const bonus = (mode === "peoes" ? 0 : space) + (mode === "atividade" ? 0 : escort);
    return Math.max(-0.25, Math.min(0.25, bonus));
  };
}
