import { Board } from "./board";
import { applyMoveOutcome, nextPlayer, type EngineGame } from "./engine";
import { equals, posKey } from "./math";
import {
  defaultScoring, isInCheck, isSquareAttacked, kingUnderAttack, pieceAttacks, playersInCheck,
  type GameRules, type ScoringPieceKind,
} from "./rules";
import { displayMs } from "./time";
import type { BoardSnapshot, GameResult, HistoryEntry, HistoryMoveEntry, Move, PieceKind, Position, TimeState } from "./types";

export const BOT_LEVELS = {
  aleatorio: { label: "Aleatório", depth: 0, nodes: 0, ms: 100 },
  capturador: { label: "Capturador", depth: 1, nodes: 180, ms: 250 },
  tatico: { label: "Tático", depth: 2, nodes: 1200, ms: 650 },
  estrategista: { label: "Estrategista", depth: 4, nodes: 7000, ms: 1800 },
} as const;

export type BotLevel = keyof typeof BOT_LEVELS;

export const DEFAULT_STRATEGIST_MS = 10_000;
export const MAX_STRATEGIST_MS = 60_000;
export const STRATEGIST_NODE_LIMITS = [120, 950, 7000, 20_000] as const;
export type StrategistNodeLimit = typeof STRATEGIST_NODE_LIMITS[number];

export function isStrategistNodeLimit(value: unknown): value is StrategistNodeLimit {
  return STRATEGIST_NODE_LIMITS.some((limit) => limit === value);
}

export function isStrategistBudget(value: unknown): value is number {
  return typeof value === "number" && value >= 1000 && value <= MAX_STRATEGIST_MS && value % 1000 === 0;
}

export interface BotMove {
  from: Position;
  to: Position;
  promotionKind?: PieceKind;
  duckTo?: Position;
}

export interface BotPosition {
  board: BoardSnapshot;
  rules: GameRules;
  scores: number[];
  eliminated: number[];
  lastMover: number | null;
  time: { flagged: boolean[] };
  result: GameResult | null;
  history: readonly HistoryEntry[];
}

export function botMoveBody(move: BotMove, historyLength: number, player: number) {
  return {
    from: move.from.join(","),
    to: move.to.join(","),
    promotionKind: move.promotionKind,
    duckTo: move.duckTo?.join(","),
    expectedTurn: { historyLength, player },
  };
}

export function botTimeBudget(
  time: TimeState & { serverNow?: number }, player: number, level: BotLevel, budget: number = BOT_LEVELS[level].ms,
) {
  if (time.control.kind === "none") return budget;
  const remaining = displayMs(time, player, player, time.serverNow ?? Date.now());
  return Math.max(1, Math.min(budget, Math.floor(remaining / 8), remaining - 250));
}

/** Espaça lances automáticos rápidos sem consumir uma fatia grande do relógio. */
export function botPaceMs(time: TimeState & { serverNow?: number }, player: number): number {
  if (time.control.kind === "none") return 750;
  const remaining = displayMs(time, player, player, time.serverNow ?? Date.now());
  return Math.max(0, Math.min(750, remaining - 3000));
}

export function playBotMove(game: EngineGame, move: BotMove, checkBefore?: ReadonlySet<number>): void {
  applyBotMove(game, move, checkBefore ?? new Set(playersInCheck(game.board)));
}

function applyBotMove(game: EngineGame, move: BotMove, before: ReadonlySet<number>, generated?: Move): void {
  const board = game.board;
  const player = board.currentPlayer;
  const original = board.get(move.from);
  const outcome = generated ? board.applyGeneratedMove(generated, move.promotionKind, move.duckTo) :
    board.move(move.from, move.to, move.promotionKind, move.duckTo);
  const piece = board.get(move.to)!.kind;
  board.setCurrentPlayer(nextPlayer(game, player));
  game.drawProposal = null;
  applyMoveOutcome(game, player, outcome.captured, before, {
    from: move.from,
    to: move.to,
    piece,
    promoted: original?.kind === "pawn" && piece !== "pawn" ? piece : null,
    castling: outcome.castling,
    capturedAt: outcome.enPassant?.capturedAt,
    duck: outcome.duck,
  });
}

function stateFrom(position: BotPosition): EngineGame {
  return {
    board: Board.fromSnapshot(position.board),
    rules: position.rules,
    scores: [...position.scores],
    eliminated: [...position.eliminated],
    lastMover: position.lastMover,
    time: position.time,
    result: position.result,
    history: [],
    scoreLog: [],
    drawProposal: null,
  };
}

function childOf(game: EngineGame, move: BotMove & { generated?: Move }, checkBefore: ReadonlySet<number>): EngineGame {
  const child: EngineGame = {
    ...game,
    board: game.board.forkPosition(),
    scores: [...game.scores],
    eliminated: [...game.eliminated],
    history: [],
    scoreLog: [],
  };
  applyBotMove(child, move, checkBefore, move.generated);
  return child;
}

interface Candidate extends BotMove {
  generated: Move;
  priority: number;
  preference: number;
  quiet: boolean;
}

interface SearchEntry {
  depth: number;
  score: number[];
  bound: "exact" | "lower" | "upper";
  move: string;
}

function duckSquares(
  board: Board, move: Move, opponents: readonly number[], samples: number, random: () => number,
): Position[] {
  const places: Position[] = [];
  function add(pos: Position): void {
    if (places.length < samples && board.canPlaceDuck(move, pos) && !places.some((square) => equals(square, pos))) {
      places.push(pos);
    }
  }

  // A origem fica vazia mesmo quando a captura de rei ainda exige o pato.
  add(move.from);
  const captured = board.get(move.to);
  const remaining = captured?.kind === "king" ? opponents.filter((p) => p !== captured.player) : opponents;
  const own = board.get(move.from)?.kind === "king" ? move.to : board.kingPos(board.currentPlayer);
  const next = remaining[0];
  if (own && next !== undefined) {
    // Considere bloquear linhas para o próprio rei após o lance. A posição
    // antiga do pato pode estar protegendo uma dessas linhas agora.
    for (const [from] of board.iterPieces(next)) {
      if (places.length >= Math.ceil(samples / 2)) break;
      if (equals(from, move.to)) continue;
      const delta = own.map((value, axis) => value - from[axis]);
      const length = Math.max(...delta.map(Math.abs));
      if (length < 2 || delta.some((step) => step !== 0 && Math.abs(step) !== length)) continue;
      const middle = Math.floor(length / 2);
      const before = places.length;
      for (const distance of [middle, middle + 1, middle - 1]) {
        if (distance <= 0 || distance >= length) continue;
        add(from.map((value, axis) => value + Math.sign(delta[axis]) * distance));
        if (places.length > before) break;
      }
    }
  }
  for (const player of remaining) {
    if (places.length >= samples - 1) break;
    const enemy = board.kingPos(player);
    if (!enemy) continue;
    add(enemy.map((value, axis) => Math.round((value + move.to[axis]) / 2)));
    if (own && places.length < samples - 1) {
      add(own.map((value, axis) => Math.round((value + enemy[axis]) / 2)));
    }
  }
  for (let i = 0; i < samples * 3 && places.length < samples; i++) {
    add(board.sizes.map((size) => Math.floor(random() * size)));
  }
  return places;
}

function duckOpponents(state: EngineGame): number[] {
  const { board, time, eliminated } = state;
  const order = board.turnOrder;
  const start = order.indexOf(board.currentPlayer);
  return [...order.slice(start + 1), ...order.slice(0, start)].filter((player) =>
    !time.flagged[player] && !eliminated.includes(player) && !board.inertPlayers.has(player));
}

const WIN = 1_000_000;
const LIMIT = Symbol("limite de busca");

export interface BotOptions {
  maxMs?: number;
  maxNodes?: number;
  random?: () => number;
  /** No Estrategista, usa o prazo para controlar o aprofundamento. */
  timed?: boolean;
  onDepth?: (depth: number, nodes: number) => void;
}

export interface BotDecision {
  move: BotMove | null;
  nodes: number;
  depth: number;
}

export function chooseBotMove(position: BotPosition, level: BotLevel, options: BotOptions = {}): BotDecision {
  const profile = BOT_LEVELS[level];
  const deadline = Date.now() + (options.maxMs ?? profile.ms);
  const game = stateFrom(position);
  const root = game.board.currentPlayer;
  const duel = game.board.duckChess ? duckOpponents(game).length === 1 : game.board.numPlayers === 2;
  const positional = profile.depth > 1;
  const guideEndgame = level === "estrategista" && duel && game.board.d === 2 &&
    !game.board.duckChess && game.rules.victory === "lastKing";
  const random = options.random ?? Math.random;
  const timed = level === "estrategista" && options.timed;
  const maxDepth = timed ? 32 : profile.depth;
  const maxNodes = options.maxNodes ?? (timed ? Infinity : profile.nodes);
  const values = defaultScoring(game.board.d).capture;
  const scoreGame = game.rules.victory === "score" && !game.board.duckChess;
  const recent = position.history.filter((entry): entry is HistoryMoveEntry => entry.type === "move" && entry.player === root).slice(-3);
  let nodes = 0;
  // Refutações silenciosas reaproveitadas na mesma distância da raiz.
  // A identidade só orienta a ordem; todo lance ainda passa pelo gerador legal.
  const cutoffMoves: (string | undefined)[] = [];
  const orderCutoffs = timed && duel && !game.board.duckChess;
  const tacticalSearch = orderCutoffs && !scoreGame;
  const table = tacticalSearch ? new Map<string, SearchEntry>() : null;
  const moveKey = (move: BotMove) => posKey(move.from) + ">" + posKey(move.to) + ":" + (move.promotionKind ?? "");

  function value(kind: PieceKind | null): number {
    if (kind === "king") return 35;
    if (kind === "joker") return 4;
    return values[kind as ScoringPieceKind] ?? 0;
  }

  function center(board: Board, pos: Position): number {
    return pos.reduce((sum, x, axis) => sum + 1 - Math.abs(2 * x / (board.sizes[axis] - 1) - 1), 0) / board.d;
  }

  function evaluate(state: EngineGame, ply: number): number[] {
    const board = state.board;
    const totals = Array<number>(board.numPlayers).fill(0);
    if (state.result) {
      const winner = state.result.type === "draw" ? null : state.result.winner;
      return totals.map((_, p) => winner === null ? 0 : p === winner ? WIN - ply : ply - WIN);
    }
    let piecesBesidesKings = 0;
    for (const [pos, piece] of board.iterPieces()) {
      if (piece.player < 0 || board.inertPlayers.has(piece.player) || state.eliminated.includes(piece.player)) continue;
      if (piece.kind !== "king") piecesBesidesKings++;
      const material = piece.kind === "joker"
        ? 1 + 0.75 * Math.min(15, value(board.jokerPattern(piece.player)))
        : value(piece.kind);
      let bonus = 0;
      if (positional && piece.kind !== "king") {
        bonus += center(board, pos) * (piece.kind === "pawn" ? 0.28 : 0.55);
        const plane = board.promotions[piece.player];
        if (piece.kind === "pawn" && plane) {
          bonus += 0.6 / Math.abs(plane.value - pos[plane.axis]);
        }
      }
      totals[piece.player] += material + bonus;
    }
    // Com ampla vantagem no final, restringir o rei e aproximar o próprio
    // ajuda a converter material em mate em vez de repetir xeques.
    if (guideEndgame && piecesBesidesKings <= 10 && Math.abs(totals[0] - totals[1]) >= 4) {
      const ahead = totals[0] > totals[1] ? 0 : 1;
      const own = board.kingPos(ahead);
      const enemy = board.kingPos(1 - ahead);
      if (own && enemy) {
        const margin = Math.min(...enemy.map((x, axis) => Math.min(x, board.sizes[axis] - 1 - x)));
        const distance = Math.max(...enemy.map((x, axis) => Math.abs(x - own[axis])));
        totals[ahead] -= 0.34 * margin + 0.20 * distance;
      }
    }
    if (board.duckChess) {
      const current = board.currentPlayer;
      const active = new Set([current, ...duckOpponents(state)]);
      for (const player of active) {
        const king = board.kingPos(player);
        if (!king) continue;
        if (player !== current && isSquareAttacked(board, king, current)) totals[player] -= 38;
        else if (player === current && kingUnderAttack(board, player, king)) totals[player] -= 2;
      }
      return totals.map((total, player) => {
        if (!active.has(player)) return -WIN / 2;
        let bestOpponent = -Infinity;
        for (const opponent of active) {
          if (opponent !== player) bestOpponent = Math.max(bestOpponent, totals[opponent]);
        }
        // Eliminar um adversário é progresso mesmo quando outro continua com mais material.
        const eliminationBonus = duel ? 0 : 3 * (board.numPlayers - active.size);
        const advantage = active.size > 1 ? total - bestOpponent : 0;
        return Math.max(-WIN / 2, Math.min(WIN / 2, advantage + eliminationBonus));
      });
    }
    for (let player = 0; player < totals.length; player++) {
      if (scoreGame) totals[player] = totals[player] * 0.55 + state.scores[player];
      if (state.eliminated.includes(player) || state.time.flagged[player]) totals[player] -= 250;
      if (positional && isInCheck(board, player)) totals[player] -= 0.35;
    }
    return totals.map((total, player) => {
      let bestOpponent = -Infinity;
      for (let p = 0; p < totals.length; p++) {
        if (p !== player) bestOpponent = Math.max(bestOpponent, totals[p]);
      }
      return Math.max(-WIN / 2, Math.min(WIN / 2, total - bestOpponent));
    });
  }

  function candidates(state: EngineGame, atRoot: boolean, tacticalOnly = false): Candidate[] {
    const { board } = state;
    const opponents = board.duckChess ? duckOpponents(state) : [];
    const list: Candidate[] = [];
    const player = board.currentPlayer;
    for (const [from, piece] of board.iterPieces(player)) {
      for (const move of board.legalMoves(from, tacticalOnly)) {
        const capture = board.get(move.enPassant?.capturedAt ?? move.to);
        const plane = board.promotions[player];
        const promotions = piece.kind === "pawn" && plane && move.to[plane.axis] === plane.value
          ? board.promotionOptions[player] : [undefined];
        const places = board.requiresDuckPlacement(from, move.to)
          ? duckSquares(board, move, opponents, profile.depth === 0 ? 3 : 6, random) : [undefined];
        for (const promotionKind of promotions) {
          for (const duckTo of places) {
            const preference = atRoot && positional && !capture && recent[recent.length - 1] &&
              equals(recent[recent.length - 1].to, from) &&
              recent.some((past) => equals(past.from, move.to)) ? -0.22 : 0;
            const priority = (capture ? 2 * value(capture.kind) - 0.15 * value(piece.kind) : 0)
              + (promotionKind ? value(promotionKind) : 0) + (move.castling ? 0.4 : 0)
              + (center(board, move.to) - center(board, from)) * 0.4 + preference + random() * 0.025;
            list.push({ from, to: move.to, promotionKind, duckTo, generated: move, priority, preference, quiet: !capture && !promotionKind });
          }
        }
        if (list.length && Date.now() >= deadline) {
          if (!atRoot) throw LIMIT;
          return list;
        }
      }
    }
    return list;
  }

  function advance(state: EngineGame, move: BotMove, checkBefore: ReadonlySet<number>): EngineGame {
    if (nodes >= maxNodes || Date.now() >= deadline) throw LIMIT;
    nodes++;
    return childOf(state, move, checkBefore);
  }

  function width(state: EngineGame, atRoot = false): number {
    if (state.board.duckChess) return atRoot ? 100 : 20;
    if (!duel) return atRoot ? 56 : 14;
    return Infinity;
  }

  // Uma troca pode atravessar o horizonte da busca. Ao final de uma
  // captura, considere a recaptura legal antes de avaliar o ganho material.
  function evaluateReplies(state: EngineGame, ply: number, alpha: number, beta: number): number[] {
    let best = evaluate(state, ply);
    const board = state.board;
    const last = state.history[0];
    const player = board.currentPlayer;
    if (level !== "estrategista" || state.result || board.duckChess || last?.type !== "move" ||
        !last.captured || last.player === player || isInCheck(board, player)) return best;
    if (duel && (player === root ? best[root] >= beta : best[root] <= alpha)) return best;

    const replies: { move: BotMove; value: number }[] = [];
    for (const [from, piece] of board.iterPieces(player)) {
      if (!pieceAttacks(board, piece, from, last.to)) continue;
      if (!board.legalMoves(from).some((move) => equals(move.to, last.to))) continue;
      const plane = board.promotions[player];
      const promotes = piece.kind === "pawn" && plane && last.to[plane.axis] === plane.value;
      const promotionKind = promotes
        ? board.promotionOptions[player].reduce((a, b) => value(b) > value(a) ? b : a)
        : undefined;
      replies.push({ move: { from, to: last.to, promotionKind }, value: value(piece.kind) });
    }
    if (!replies.length) return best;
    replies.sort((a, b) => a.value - b.value);
    const checkBefore = new Set(playersInCheck(board));
    for (const { move } of replies.slice(0, 2)) {
      const reply = evaluate(advance(state, move, checkBefore), ply + 1);
      if (reply[player] > best[player]) best = reply;
      if (duel && (player === root ? best[root] >= beta : best[root] <= alpha)) break;
    }
    return best;
  }

  function quiescence(state: EngineGame, ply: number, left: number, alpha: number, beta: number): number[] {
    const board = state.board;
    const player = board.currentPlayer;
    const stand = evaluate(state, ply);
    if (state.result || left === 0) return stand;
    const inCheck = isInCheck(board, player);
    const maximizing = player === root;
    let best = inCheck ? undefined : stand;
    if (best) {
      if (maximizing) alpha = Math.max(alpha, best[root]);
      else beta = Math.min(beta, best[root]);
      if (alpha >= beta) return best;
    }
    const moves = candidates(state, false, !inCheck).sort((a, b) => b.priority - a.priority);
    if (!moves.length) return stand;
    const checkBefore = new Set(playersInCheck(board));
    for (const move of moves) {
      const rating = quiescence(advance(state, move, checkBefore), ply + 1, left - 1, alpha, beta);
      if (!best || rating[player] > best[player]) best = rating;
      if (maximizing) alpha = Math.max(alpha, best[root]);
      else beta = Math.min(beta, best[root]);
      if (alpha >= beta) break;
    }
    return best ?? stand;
  }

  function search(state: EngineGame, depth: number, ply: number, alpha: number, beta: number): number[] {
    if (depth === 0 || state.result) {
      return tacticalSearch ? quiescence(state, ply, 4, alpha, beta) : evaluateReplies(state, ply, alpha, beta);
    }
    // O ply faz parte da chave porque a pontuação de mate depende da distância da raiz.
    // As regras, os planos de promoção e os jogadores sinalizados são fixos por busca.
    const key = table ? `${ply}/${state.lastMover}/${state.eliminated.join(",")}/${state.board.searchKey()}` : "";
    const entry = table?.get(key);
    if (entry && entry.depth >= depth &&
        (entry.bound === "exact" || (entry.bound === "lower" && entry.score[root] >= beta) ||
         (entry.bound === "upper" && entry.score[root] <= alpha))) return entry.score;
    const initialAlpha = alpha;
    const initialBeta = beta;
    const player = state.board.currentPlayer;
    const cutoffIndex = ply * state.board.numPlayers + player;
    const cutoff = orderCutoffs ? cutoffMoves[cutoffIndex] : undefined;
    const moves = candidates(state, false);
    if (moves.length === 0) return evaluate(state, ply);
    if (cutoff || entry) {
      for (const move of moves) {
        const key = moveKey(move);
        if (move.quiet && key === cutoff) move.priority += 1.4;
        if (key === entry?.move) move.priority += WIN;
      }
    }
    moves.sort((a, b) => b.priority - a.priority);
    const checkBefore = new Set(playersInCheck(state.board));
    let best: number[] | undefined;
    let bestMove = moves[0];
    for (const move of moves.slice(0, width(state))) {
      const ratings = search(advance(state, move, checkBefore), depth - 1, ply + 1, alpha, beta);
      if (!best || ratings[player] > best[player]) {
        best = ratings;
        bestMove = move;
      }
      if (duel) {
        if (player === root) alpha = Math.max(alpha, best[root]);
        else beta = Math.min(beta, best[root]);
        if (alpha >= beta) {
          if (orderCutoffs && move.quiet) cutoffMoves[cutoffIndex] = moveKey(move);
          break;
        }
      }
    }
    if (table && best && (!entry || entry.depth <= depth)) {
      if (table.size >= 24_000 && !entry) table.delete(table.keys().next().value!);
      table.set(key, { depth, score: best, move: moveKey(bestMove),
        bound: best[root] <= initialAlpha ? "upper" : best[root] >= initialBeta ? "lower" : "exact" });
    }
    return best!;
  }

  if (game.result) return { move: null, nodes: 0, depth: 0 };
  const candidatesAtRoot = candidates(game, true);
  if (candidatesAtRoot.length === 0) return { move: null, nodes: 0, depth: 0 };
  const ordered = candidatesAtRoot.sort((a, b) => b.priority - a.priority);
  let best = profile.depth === 0 ? ordered[Math.floor(random() * ordered.length)] : ordered[0];
  let completeDepth = 0;
  let bestScore = -Infinity;
  const checkBefore = new Set(playersInCheck(game.board));
  const branches: { move: Candidate; state: EngineGame; score: number }[] = [];
  try {
    for (let depth = 1; depth <= maxDepth; depth++) {
      let iterationBest = -Infinity;
      if (depth === 1) {
        for (const move of ordered.slice(0, width(game, true))) {
          const state = advance(game, move, checkBefore);
          const score = evaluate(state, 1)[root] + move.preference;
          branches.push({ move, state, score });
          if (score > bestScore) {
            best = move;
            bestScore = score;
          }
        }
      } else {
        branches.sort((a, b) => b.score - a.score);
        let iterationMove = best;
        for (const branch of branches) {
          const alpha = duel ? iterationBest - branch.move.preference : -Infinity;
          const score = search(branch.state, depth - 1, 1, alpha, Infinity)[root] + branch.move.preference;
          branch.score = score;
          if (score > iterationBest) {
            iterationBest = score;
            iterationMove = branch.move;
          }
        }
        best = iterationMove;
        bestScore = iterationBest;
      }
      completeDepth = depth;
      options.onDepth?.(depth, nodes);
      if (bestScore >= WIN - depth) break;
    }
  } catch (error) {
    if (error !== LIMIT) throw error;
  }
  const { from, to, promotionKind, duckTo } = best;
  return { move: { from, to, promotionKind, duckTo }, nodes, depth: completeDepth };
}

export function isBotLevel(value: unknown): value is BotLevel {
  return typeof value === "string" && Object.hasOwn(BOT_LEVELS, value);
}

export interface BotTask {
  type: "bot-task";
  id: string;
  gameId: string;
  player: number;
  historyLength: number;
  level: BotLevel;
  thinkMs?: number;
  maxNodes?: StrategistNodeLimit;
}
