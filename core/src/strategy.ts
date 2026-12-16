import type { Board } from "./board";
import { equals, posKey } from "./math";
import { attackAfterMove, kingNeighbors } from "./moves";
import { kingUnderAttack, pieceAttacks } from "./rules";
import type { HistoryEntry, Move, PieceKind, Position, Piece } from "./types";

/** Distância total às bordas mais próximas em cada eixo. */
function cornerDistance(board: Board, pos: Position): number {
  return pos.reduce((sum, x, axis) => sum + Math.min(x, board.sizes[axis] - 1 - x), 0);
}

/** Mede as fugas legais do rei isolado, inclusive a captura da dama. */
function kingEscapes(board: Board, king: Position, player: number): number {
  const current = board.currentPlayer;
  board.setCurrentPlayer(player);
  try {
    return board.legalMoves(king).length;
  } finally {
    board.setCurrentPlayer(current);
  }
}

export function queenEndgame(
  board: Board, pieces: [Position, Piece][], totals: number[],
  method: "canto" | "fugas" | "combinado",
): void {
  const queen = pieces.find(([, piece]) => piece.kind === "queen");
  if (!queen) return;
  const attacker = queen[1].player;
  const enemies = pieces.filter(([, piece]) => !board.allied(piece.player, attacker));
  if (enemies.length !== 1 || enemies[0][1].kind !== "king") return;
  const [king, defender] = enemies[0];
  if (method !== "fugas") totals[defender.player] += 0.75 * cornerDistance(board, king);
  if (method !== "canto") totals[defender.player] += 0.08 * kingEscapes(board, king, defender.player);
  const support = board.kingPos(attacker);
  if (support) totals[attacker] -= 0.35 * kingDistance(king, support);
}

// O rei pode andar em vários eixos no mesmo lance.
function kingDistance(a: Position, b: Position): number {
  let distance = 0;
  for (let i = 0; i < a.length; i++) distance = Math.max(distance, Math.abs(a[i] - b[i]));
  return distance;
}

export interface EscortPlan {
  pawnId: number;
  next: Position;
}

/** Escolha um peão que o jogador possa avançar ou que seu rei possa apoiar. */
export function chooseEscortPlan(board: Board, player: number, previousPawn?: number): EscortPlan | undefined {
  const king = board.kingPos(player);
  if (!king) return;
  let best: EscortPlan | undefined;
  let bestScore = 0;
  for (const [pawn, piece] of board.iterPieces()) {
    if (piece.kind !== "pawn" || piece.id === undefined ||
        !board.allied(player, piece.player) || board.inertPlayers.has(piece.player)) continue;
    const plane = board.promotions[piece.player];
    if (!plane) continue;
    const left = plane.value - pawn[plane.axis];
    const next = pawn.map((x, axis) => axis === plane.axis ? x + Math.sign(left) : x);
    const blocker = board.get(next);
    if (blocker && (blocker.player < 0 || board.allied(player, blocker.player))) continue;
    const score = 3 / Math.abs(left) + (blocker ? -0.30 : 0.30)
      - 0.4 * kingDistance(king, next) + (previousPawn === piece.id ? 0.45 : 0);
    if (score > bestScore) {
      bestScore = score;
      best = { pawnId: piece.id, next };
    }
  }
  return best;
}

export function escortProgress(plan: EscortPlan, move: Move, piece: Piece): number {
  if (piece.id === plan.pawnId) return 0.22;
  if (piece.kind !== "king" || equals(move.to, plan.next)) return 0;
  return 0.16 * (kingDistance(move.from, plan.next) - kingDistance(move.to, plan.next));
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

// A dama cobre toda a vizinhança ao dar um passo para dentro em um
// ou mais eixos de borda. O rei atacante precisa proteger a casa escolhida.
function matingSquares(board: Board, king: Position): Position[] {
  const squares = [king];
  for (let i = 0; i < board.d; i++) {
    if (king[i] !== 0 && king[i] !== board.sizes[i] - 1) continue;
    const step = king[i] === 0 ? 1 : -1;
    squares.push(...squares.map(pos => pos.map((x, axis) => axis === i ? x + step : x)));
  }
  return squares.slice(1);
}

export const SIEGE_MODES = [
  "cerco", "apoio", "territorio", "rede", "passo", "contato", "eixo", "barreira",
] as const;
export type SiegeMode = typeof SIEGE_MODES[number];

export function isSiegeMode(mode: string): mode is SiegeMode {
  return SIEGE_MODES.some(value => value === mode);
}

// Projete o defensor sobre uma face, a dama uma casa para dentro e o
// rei atacante duas. A distância lateral distingue aproximações em 4D.
function supportPlan(
  board: Board, player: number, king: Position, support: Position,
  history: readonly HistoryEntry[], mode: SiegeMode,
) {
  if (mode !== "cerco" && mode !== "apoio" && mode !== "territorio") return;
  const trail = [king];
  for (let i = history.length - 1; i >= 0 && trail.length < 5; i--) {
    const entry = history[i];
    if (entry.type !== "move" || entry.captured || entry.promoted) break;
    if (entry.player !== player) trail.push(entry.from);
  }
  // Se o rei não cedeu ao menos duas casas de distância total nas
  // últimas respostas, reconsidere a face e privilegie xeques apoiados.
  const center = cornerDistance(board, king);
  const stalled = trail.length >= 4 && trail.every(p => cornerDistance(board, p) <= center + 1);
  if (mode === "apoio" && kingDistance(support, king) < 4 && !stalled) return;
  const stuck = stalled && trail.length === 5 && trail.every(p => p.every((x, i) => x > 0 && x < board.sizes[i] - 1));
  if (mode === "territorio" && kingDistance(support, king) < 4 && !stuck) return;
  let best = Infinity;
  let target = king;
  const distance = (a: Position, b: Position) => a.reduce((sum, x, i) => sum + Math.abs(x - b[i]), 0);
  for (let i = 0; i < board.d; i++) {
    if (board.sizes[i] < 3) continue;
    for (const edge of [0, board.sizes[i] - 1]) {
      const goal = [...king];
      goal[i] = edge === 0 ? 2 : edge - 2;
      const route = 2 * Math.abs(king[i] - edge) + distance(support, goal)
        + (stalled ? 0 : trail.reduce((sum, p) => sum + Math.abs(p[i] - edge), 0) / trail.length);
      if (route < best) {
        best = route;
        target = goal;
      }
    }
  }
  const initial = distance(support, target);
  const before = distance(support, king);
  return {
    measure: mode === "territorio" && stuck,
    bonus: (own: Position, pressure: number, escapes: number) =>
      0.32 * (initial - distance(own, target)) + 0.18 * (before - distance(own, king))
      + (stalled ? 0.9 : 0.55) * pressure - 0.008 * escapes,
  };
}

// União das casas alcançáveis em até dois passos com o ataque imóvel.
// A primeira camada já foi contada. A origem não é território novo.
function secondRing(board: Board, king: Position, neighbors: Position[]) {
  const index = new Map<string, number>();
  const squares: Position[] = [];
  const routes = neighbors.map(first => {
    const ids: number[] = [];
    for (const second of kingNeighbors(board, first)) {
      if (kingDistance(king, second) <= 1) continue;
      const key = posKey(second);
      let id = index.get(key);
      if (id === undefined) {
        id = squares.length;
        index.set(key, id);
        squares.push(second);
      }
      ids.push(id);
    }
    return ids;
  });
  const seen = new Uint8Array(squares.length);
  return (exits: number[], safe: (pos: Position) => boolean) => {
    seen.fill(0);
    let count = exits.length;
    for (const exit of exits) {
      for (const id of routes[exit]) {
        if (seen[id]) continue;
        seen[id] = 1;
        if (safe(squares[id])) count++;
      }
    }
    return count;
  };
}

// No final livre de rei e dama contra rei, o defensor desocupa a origem
// ao fugir. O único obstáculo possível entre a dama e o alvo é o rei dela.
function queenCovers(queen: Position, own: Position, target: Position): boolean {
  let distance = 0, step = 0;
  for (let i = 0; i < queen.length; i++) {
    const delta = Math.abs(target[i] - queen[i]);
    if (!delta) continue;
    if (distance && distance !== delta) return false;
    distance = delta;
    step = Math.abs(own[i] - queen[i]);
  }
  if (!distance) return false;
  if (!step || step >= distance) return true;
  // O rei só bloqueia se estiver na mesma fração do raio em todos os eixos.
  for (let i = 0; i < queen.length; i++) {
    if ((own[i] - queen[i]) * distance !== (target[i] - queen[i]) * step) return true;
  }
  return false;
}

/** Só no duelo de rei e dama contra rei, sem obstáculos. As fugas do
 * defensor ficam nas mesmas casas vizinhas para todos os lances da raiz. */
export function queenSiege(
  board: Board, player: number, king: Position, force: boolean,
  plan?: { history: readonly HistoryEntry[]; mode: SiegeMode },
  collect = false,
) {
  const support = board.kingPos(player);
  if (!support || board.duckChess || board.hasWalls) return;
  const pieces = [...board.iterPieces()];
  if (pieces.length !== 3) return;
  const queen = pieces.find(([, p]) => p.player === player && p.kind === "queen");
  if (!queen) return;

  const distance = (pos: Position) => pos.reduce((sum, x, i) => sum + Math.abs(x - king[i]), 0);
  const guide = plan && supportPlan(board, player, king, support, plan.history, plan.mode);
  const initialDistance = distance(support);
  const center = cornerDistance(board, king);
  const neighbors = kingNeighbors(board, king).map(to => ({
    margins: collect ? to.map((x,i) => Math.min(x, board.sizes[i]-1-x)).sort((a,b) => a-b) : undefined,
    to, center: cornerDistance(board, to), targets: force || collect ? matingSquares(board, to) : [],
    // Depois desta fuga ainda há um único passo do defensor até o terceiro ataque.
    interior: force && board.d === 4 && to.every((x, i) => x >= 2 && x < board.sizes[i] - 2),
  }));
  const measure = guide?.measure && secondRing(board, king, neighbors.map(s => s.to));
  return (move: Move, piece: Piece, proofOnly = false) => {
    const ownKing = piece.kind === "king" ? move.to : support;
    const queenPos = piece.kind === "queen" ? move.to : queen[0];
    const check = queenCovers(queenPos, ownKing, king);
    const exits: number[] | undefined = measure ? [] : undefined;
    let escapes = 0;
    let mostCentral = 0;
    let deepEscape = false;
    let losingReplies = 0;
    let deep = 0, safeCenter = 0, pair = 0, ties = 0, margin = 0;
    let finishes = force ? new Map<string, Position>() : undefined;
    for (let index = 0; index < neighbors.length; index++) {
      const square = neighbors[index];
      if (kingDistance(ownKing, square.to) <= 1) continue;
      if (equals(queenPos, square.to)) return { priority: -10, firstPlyBonus: -5 };
      if (queenCovers(queenPos, ownKing, square.to)) continue;
      escapes++;
      if (square.interior) deepEscape = true;
      exits?.push(index);
      mostCentral = Math.max(mostCentral, square.center);
      if (finishes || plan?.mode === "rede" || collect) {
        const target = square.targets.find(to => kingDistance(ownKing, to) === 1 &&
          queenCovers(queenPos, ownKing, to));
        if (target) {
          losingReplies++;
          finishes?.set(posKey(square.to), target);
        } else if (proofOnly) return;
        else {
          finishes = undefined;
          if (square.margins) {
            const [first, second] = square.margins;
            if (first >= 2) deep++;
            margin = Math.max(margin, first);
            pair = Math.max(pair, first + second);
            if (square.center > safeCenter) { safeCenter = square.center; ties = 0; }
            if (square.center === safeCenter) ties++;
          }
        }
      }
    }
    // O motor ainda vai confirmar mate ou afogamento ao simular o lance.
    if (!escapes) return check ? { priority: 60, firstPlyBonus: 0, mateNow: true } : { priority: -10, firstPlyBonus: -5 };

    const stats = collect ? [escapes, escapes-losingReplies, deep, safeCenter, pair, ties, margin, Number(check)] : undefined;
    if (finishes) return { stats, priority: 45, firstPlyBonus: 0, matePlan: { queenPos, finishes } };

    // A distância de Chebyshev não distingue quantos eixos já estão alinhados.
    // Um xeque de perto com apoio obriga o rei a sair da vizinhança da dama.
    const approach = initialDistance - distance(ownKing);
    const pressure = check && kingDistance(queenPos, king) === 1 ? 1.5 : 0;
    const firstPlyBonus = pressure + 0.22 * approach + 0.8 * (center - mostCentral) - 0.01 * escapes;
    const territory = measure && exits ? measure(exits, to => kingDistance(ownKing, to) > 1 &&
      (equals(to, queenPos) || !queenCovers(queenPos, ownKing, to))) : 0;
    // A fração de respostas que permitem mate é só uma preferência.
    // Somente a confirmação no motor de regras pode encerrar a busca.
    let siege: number | undefined;
    switch (plan?.mode) {
      case "passo": siege = kingDistance(support, king) >= 4 ? 0.28 * approach : 0; break;
      case "eixo": siege = 0.14 * approach + (distance(queenPos) === 1 ? 0.7 : 0.12) * pressure; break;
      case "barreira": siege = 0.16 * approach + 0.12 * pressure - 0.012 * escapes; break;
      case "contato": siege = 0.16 * approach + 0.23 * pressure; break;
      case "rede": siege = 0.12 * approach + 0.18 * pressure + 0.9 * losingReplies / escapes; break;
      default: siege = guide && guide.bonus(ownKing, pressure, escapes) - 0.008 * territory;
    }
    return { stats, priority: (check ? 30 : 0) + 2 * firstPlyBonus, firstPlyBonus, escapes, deepEscape, siege };
  };
}

/** Ao redor do rei isolado, conte as saídas da próxima casa, descontando
 * paredes. As peças móveis são avaliadas pelas respostas legais do motor. */
export function cagePlan(board: Board, player: number) {
  const king = board.kingPos(1 - player);
  const support = board.kingPos(player);
  if (!king || !support) return;
  const own = [...board.iterPieces(player)].filter(([, p]) => p.kind !== "king");
  if (!own.length || own.length > 2) return;
  const principal = own.find(([, p]) => p.kind === "queen" || p.kind === "amazon");
  if (!principal) return;
  const other = own.find(entry => entry !== principal);
  const dist = (pos: Position) => pos.reduce((n, x, i) => n + Math.abs(x - king[i]), 0);
  const capacity = 3 ** board.d - 1;
  // Uma casa de saída volta a aparecer em muitos lances candidatos. Só
  // a geometria fixa pode ser compartilhada entre eles, nunca a legalidade.
  const spaceBySquare = new Map<string, number>();
  function space(pos: Position) {
    const key = posKey(pos);
    let value = spaceBySquare.get(key);
    if (value === undefined) {
      const room = kingNeighbors(board, pos).filter(to => board.get(to)?.kind !== "wall").length / capacity;
      const centrality = pos.reduce((n, x, i) =>
        n + Math.min(x, board.sizes[i] - 1 - x) / (board.sizes[i] - 1), 0);
      value = 2 * room + 2.3 * centrality;
      spaceBySquare.set(key, value);
    }
    return value;
  }
  return (move: Move, replies: Move[]) => {
    const after = (pos: Position) => equals(move.from, pos) ? move.to : pos;
    const major = after(principal[0]);
    const approach = dist(support) - dist(after(support));
    const helper = other ? dist(other[0]) - dist(after(other[0])) : 0;
    // Um contato alinhado restringe a fuga no eixo do xeque. O defensor
    // ainda escolhe a resposta que dá acesso à região mais aberta.
    const contact = kingDistance(major, king) === 1 ? (dist(major) === 1 ? 2 : 1) : 0;
    let widest = 0;
    for (const reply of replies) widest = Math.max(widest, space(reply.to));
    return 0.30 * approach + 0.08 * helper + contact
      + space(king) - widest - 2 * replies.length / capacity - 0.08 * dist(major);
  };
}
