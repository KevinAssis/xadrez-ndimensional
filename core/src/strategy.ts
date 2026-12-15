import type { Board } from "./board";
import { equals } from "./math";
import { attackAfterMove } from "./moves";
import { kingUnderAttack, pieceAttacks } from "./rules";
import type { Move, PieceKind, Position, Piece } from "./types";

// O rei pode andar em vários eixos no mesmo lance.
function kingDistance(a: Position, b: Position): number {
  let distance = 0;
  for (let i = 0; i < a.length; i++) distance = Math.max(distance, Math.abs(a[i] - b[i]));
  return distance;
}

/** Aproxime os reis dos peões disputados e preserve material para dar mate. */
export function teamEndgame(
  board: Board, totals: number[], pieces: [Position, Piece][],
) {
  const teams = board.teams;
  if (!teams) return;
  const kings = pieces.filter(([, piece]) => piece.kind === "king");
  const pawns = pieces.filter(([, piece]) => piece.kind === "pawn");
  const onlyKings = new Set(teams);
  for (const [, piece] of pieces) {
    if (piece.kind !== "king") onlyKings.delete(teams[piece.player]);
  }
  const material = [...totals];
  for (const [pos, pawn] of pawns) {
    const plane = board.promotions[pawn.player];
    if (!plane) continue;
    const goal = pos.map((x, i) => i === plane.axis ? plane.value : x);
    let support = Infinity;
    let defender = Infinity;
    let escort = Infinity;
    let blocker = Infinity;
    for (const [king, owner] of kings) {
      const distance = kingDistance(pos, king);
      const toGoal = kingDistance(goal, king);
      if (board.allied(pawn.player, owner.player)) {
        support = Math.min(support, distance);
        escort = Math.min(escort, toGoal);
      } else {
        defender = Math.min(defender, distance);
        blocker = Math.min(blocker, toGoal);
      }
    }
    totals[pawn.player] += 0.6 / support - 1.2 / defender;
    if (Math.abs(plane.value - pos[plane.axis]) <= 2) {
      totals[pawn.player] += (escort === 0 ? 0 : 0.9 / escort) - 1.2 / (1 + blocker);
    }
  }
  // Desconte uma vez por time que ficou só com reis.
  for (const [, king] of kings) {
    if (onlyKings.delete(teams[king.player])) totals[king.player] -= 3;
  }
  // A pressão nas bordas não deve valer mais que a vantagem material.
  const maxPairs = Math.floor(kings.length ** 2 / 4);
  const maxMargin = board.sizes.reduce((sum, n) => sum + Math.min(2, Math.floor((n - 1) / 2)), 0);
  const edgeWeight = Math.min(0.2, 3.2 / Math.max(1, maxPairs * maxMargin));
  for (const [pos, king] of kings) {
    let lead = 0;
    for (let p = 0; p < totals.length; p++) {
      lead += board.allied(p, king.player) ? material[p] : -material[p];
    }
    if (lead < 4) continue;
    let nearest = Infinity;
    for (const [enemy, opponent] of kings) {
      if (board.allied(king.player, opponent.player)) continue;
      nearest = Math.min(nearest, kingDistance(pos, enemy));
      for (let i = 0; i < enemy.length; i++) {
        totals[king.player] -= edgeWeight * Math.min(2, enemy[i], board.sizes[i] - 1 - enemy[i]);
      }
    }
    if (nearest < Infinity) totals[king.player] += 1 / nearest;
  }
}

/** Interponha o pato na linha do atacante, mesmo se o pato anterior a escondia. */
export function duckBlocks(
  board: Board, piece: Piece, move: Move, opponent: number, atRoot: boolean, random: () => number,
): Position[] {
  const after = attackAfterMove(board, piece, move);
  after.liftDuck = true;
  const king = piece.kind === "king" ? move.to : board.kingPos(piece.player);
  const targets = king && piece.kind !== "king" ? [king, move.to] : [move.to];
  for (const target of targets) {
    for (const [from, enemy] of board.iterPieces(opponent)) {
      if (equals(from, move.to) || (move.enPassant && equals(from, move.enPassant.capturedAt))) continue;
      if (!pieceAttacks(board, enemy, from, target, after)) continue;
      const delta = target.map((v, i) => v - from[i]);
      const length = Math.max(...delta.map(Math.abs));
      if (length < 2 || delta.some(v => v !== 0 && Math.abs(v) !== length)) continue;
      for (let step = 1; step < length; step++) {
        const block = from.map((v, i) => v + step * Math.sign(delta[i]));
        if (board.canPlaceDuck(move, block)) return [block];
      }
    }
  }
  // Sem interposição útil, varie o bloqueio só na raiz. Nos ramos internos
  // mantenha espaço para respostas com outras peças.
  const places = [move.from];
  if (atRoot) {
    for (let i = 0; i < 6; i++) {
      const pos = board.sizes.map(size => Math.floor(random() * size));
      if (!equals(pos, move.from) && board.canPlaceDuck(move, pos)) {
        places.push(pos);
        break;
      }
    }
  }
  return places;
}

/** Valor em peões de ameaças, cobertura, espaço e progressão. As sondagens
 * não dependem do volume do tabuleiro (especialmente importante em 4D). */
export function centralSquares(board: Board) {
  const centers = board.sizes.map(n => Math.floor((n - 1) / 2));
  const targets = [centers];
  for (let a = 0; a < board.d; a++) {
    if (board.sizes[a] % 2 === 0) targets.push(...targets.map(pos =>
      pos.map((x, i) => x + Number(i === a))));
  }
  return targets;
}

/** Estima o ganho se o peão avançar ou capturar no plano. A casa de
 * origem pode estar obstruindo justamente a linha de recaptura. */
function promotionThreat(
  board: Board, pawn: Piece, from: Position, next: Position, left: number,
  pieces: [Position, Piece][], value: (kind: PieceKind) => number,
): number {
  const player = pawn.player;
  const plane = board.promotions[player]!;
  const gain = Math.max(...board.promotionOptions[player].map(value)) - value("pawn");
  let best = 0;
  if (board.isEmpty(next)) {
    const to = next.map((x, i) => i === plane.axis ? plane.value : x);
    if (board.isEmpty(to)) {
      const after = attackAfterMove(board, pawn, { from, to, captures: false });
      if (!kingUnderAttack(board, player, to, after)) best = gain;
    }
  }
  if (Math.abs(left) === 1) {
    for (const [to, target] of pieces) {
      if (to[plane.axis] !== plane.value || board.allied(player, target.player) || target.kind === "king") continue;
      if (!pieceAttacks(board, pawn, from, to)) continue;
      const after = attackAfterMove(board, pawn, { from, to, captures: true });
      const recapture = kingUnderAttack(board, player, to, after);
      best = Math.max(best, value(target.kind) + (recapture ? -1 : gain));
    }
  }
  return Math.min(12, best) * (player === board.currentPlayer ? 0.45 : 0.24) / (left * left);
}

export function positionalPlan(
  board: Board, scores: number[], value: (kind: PieceKind) => number,
  pieces: [Position, Piece][], centers: Position[], assessPromotion: boolean,
) {
  const ending = pieces.length <= 6 * board.numPlayers;
  const targets = centers.filter(pos => (board.get(pos)?.player ?? 0) >= 0);
  for (const [pos, piece] of pieces) {
    const p = piece.player;
    const plane = board.promotions[p];
    if (piece.kind === "pawn" && plane) {
      const left = plane.value - pos[plane.axis];
      const next = pos.map((x, a) => a === plane.axis ? x + Math.sign(left) : x);
      if (board.isEmpty(next)) scores[p] += (ending ? 1.8 : 0.75) / (left * left);
      if (assessPromotion && pieces.length <= 64 && Math.abs(left) <= 2) {
        scores[p] += promotionThreat(board, piece, pos, next, left, pieces, value);
      }
    }
    if (piece.kind === "king") {
      if (!ending && plane) {
        const lateral = pos.filter((_, i) => i !== plane.axis);
        const sizes = board.sizes.filter((_, i) => i !== plane.axis);
        const edge = Math.min(...lateral.map((x, i) => Math.min(x, sizes[i] - 1 - x)));
        scores[p] += edge <= 1 ? 0.36 : 0;
        if (!board.kingMovedBy(p)) scores[p] += 0.16;
      }
    } else {
      for (const square of targets) {
        if (pieceAttacks(board, piece, pos, square)) scores[p] += 0.32 / targets.length;
      }
    }
    // A cobertura é geométrica e pode incluir peças cravadas.
    // Limita o trabalho quadrático em montagens com muitos exércitos.
    if (pieces.length > 64) continue;
    let covered = false;
    let attacker = Infinity;
    for (const [from, other] of pieces) {
      if (other === piece || !pieceAttacks(board, other, from, pos)) continue;
      if (board.allied(other.player, p)) covered = true;
      else attacker = Math.min(attacker, value(other.kind));
    }
    if (covered) scores[p] += piece.kind === "king" ? 0.16 : 0.06;
    if (attacker !== Infinity && piece.kind !== "king") {
      const risk = Math.max(0, value(piece.kind) - (covered ? attacker : 0));
      scores[p] -= (p === board.currentPlayer ? 0.08 : 0.36) * risk;
    }
  }
}
