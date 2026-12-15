import type { Board } from "./board";
import { equals } from "./math";
import { attackAfterMove } from "./moves";
import { isSquareAttacked, kingUnderAttack, pieceAttacks, playersInCheck } from "./rules";
import type { Move, Piece, Position } from "./types";

export type Structure = "postos" | "ruptura" | "apoio" | "completa" | "parceria";

interface Pawn {
  pos: Position;
  piece: Piece;
  axis: number;
  step: number;
  left: number;
  next: Position;
}

// Projete avanços retos até a casa de onde o peão atacaria o alvo.
// Peças móveis podem sair. Uma parede interrompe a projeção.
function canContest(board: Board, pawn: Pawn, target: Position, includeBlock: boolean) {
  const { pos, axis, step, left } = pawn;
  let lateral = false;
  for (let i = 0; i < pos.length; i++) {
    if (i === axis) continue;
    const delta = Math.abs(pos[i] - target[i]);
    if (delta > 1) return false;
    if (delta) lateral = true;
  }
  if (!lateral && !includeBlock) return false;
  const steps = (target[axis] - pos[axis]) * step - Number(lateral);
  if (steps < 0 || steps > left || (lateral && steps === left)) return false;
  const square = [...pos];
  // Em eixos muito longos, mantenha a hipótese de contestação.
  for (let i = 0; i < Math.min(steps, 8); i++) {
    square[axis] += step;
    if (board.get(square)?.kind === "wall") return false;
  }
  return true;
}

// Uma vaga aliada ainda não pode tirar a própria peça do ataque se o
// agressor jogar primeiro. Considere o turno circular, inclusive após saltos.
function partnerDefense(board: Board) {
  if (!board.teams) return;
  const player = board.currentPlayer;
  const order = board.turnOrder;
  const start = order.indexOf(player);
  const enemies: number[] = [];
  const urgent: { pos: Position; attackers: number[]; covered: boolean }[] = [];
  for (let i = 1; i < order.length; i++) {
    const slot = order[(start + i) % order.length];
    if (board.inertPlayers.has(slot)) continue;
    if (!board.allied(player, slot)) {
      enemies.push(slot);
      continue;
    }
    for (const [pos, piece] of board.iterPieces(slot)) {
      if (piece.kind === "king") continue;
      const attackers = enemies.filter(enemy => isSquareAttacked(board, pos, enemy));
      if (attackers.length) urgent.push({ pos, attackers, covered: isSquareAttacked(board, pos, player) });
    }
  }
  if (!urgent.length) return;
  return (move: Move, piece: Piece) => {
    if (move.castling || move.enPassant) return 0;
    const after = attackAfterMove(board, piece, move);
    let score = 0;
    for (const { pos, attackers, covered } of urgent) {
      if (!attackers.some(p => isSquareAttacked(board, pos, p, after))) score += 0.25;
      else {
        const defended = isSquareAttacked(board, pos, player, after) ||
          pieceAttacks(board, piece, move.to, pos, after);
        score += 0.14 * (Number(defended) - Number(covered));
      }
    }
    return Math.max(-0.30, Math.min(0.30, score));
  };
}

export function structurePlan(board: Board, mode: Structure) {
  const player = board.currentPlayer;
  if (playersInCheck(board).some(p => board.allied(player, p))) return;
  if (mode === "parceria") return partnerDefense(board);
  const allies: Pawn[] = [], rivals: Pawn[] = [];
  for (const [pos, piece] of board.iterPieces()) {
    if (piece.kind !== "pawn" || board.inertPlayers.has(piece.player)) continue;
    const plane = board.promotions[piece.player];
    if (!plane) continue;
    const { axis, value } = plane;
    const step = Math.sign(value - pos[axis]);
    const next = [...pos];
    next[axis] += step;
    const side = board.allied(player, piece.player) ? allies : rivals;
    side.push({ pos, piece, axis, step, left: Math.abs(value - pos[axis]), next });
    if (allies.length + rivals.length > 48) return;
  }
  if (!allies.length) return;

  const guards = (pawn: Pawn, to: Position) => pieceAttacks(board, pawn.piece, pawn.pos, to);
  const barriers = mode === "ruptura" || mode === "completa" ? rivals.filter(enemy =>
    allies.some(p => equals(p.next, enemy.pos)) ||
    rivals.some(other => other !== enemy && board.allied(enemy.piece.player, other.piece.player) &&
      guards(enemy, other.pos))) : [];
  const runners = mode === "apoio" || mode === "completa" ? allies.filter(p => {
    if (p.left > 6) return false;
    const square = [...p.pos];
    for (let i = 0; i < p.left; i++) {
      square[p.axis] += p.step;
      if (board.get(square)?.kind === "wall" || rivals.some(enemy => canContest(board, enemy, square, true))) return false;
    }
    return true;
  }) : [];
  const posts = mode === "postos" || mode === "completa";
  const plane = board.promotions[player];
  if (!posts && !barriers.length && !runners.length) return;

  return (move: Move, piece: Piece) => {
    if (move.castling || move.enPassant || piece.kind === "king") return 0;
    const after = attackAfterMove(board, piece, move);
    const supported = allies.some(p => p.piece !== piece && guards(p, move.to));
    const threatened = kingUnderAttack(board, player, move.to, after);
    if (threatened && !(piece.kind === "pawn" && supported)) return 0;
    let score = 0;
    if (piece.kind === "pawn") {
      // Um avanço pode atacar a base de uma cadeia ou o bloqueador de um aliado.
      for (const barrier of barriers) {
        if (equals(move.to, barrier.pos) || pieceAttacks(board, piece, move.to, barrier.pos, after)) {
          score += supported ? 0.18 : 0.09;
          break;
        }
      }
    } else if (posts && plane && supported && !rivals.some(p => canContest(board, p, move.to, false))) {
      const axis = plane.axis;
      if (2 * Math.abs(plane.value - move.to[axis]) <= board.sizes[axis] - 1) score += 0.16;
    }
    for (const pawn of runners) {
      if (piece === pawn.piece) {
        if (!move.captures) score += (supported ? 0.45 : 0.22) / pawn.left;
        continue;
      }
      const weight = (pawn.piece.player === player ? 0.22 : 0.36) / pawn.left;
      const change = (target: Position) =>
        Number(pieceAttacks(board, piece, move.to, target, after)) -
        Number(pieceAttacks(board, piece, move.from, target));
      score += weight * (change(pawn.pos) + change(pawn.next));
      if (equals(move.from, pawn.next)) score += weight;
      if (equals(move.to, pawn.next)) score -= weight;
    }
    return Math.max(-0.3, Math.min(0.3, score));
  };
}
