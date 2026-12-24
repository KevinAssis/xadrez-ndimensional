import { BotMemory, type SearchEntry } from "./bot-memory";
export { BotMemory } from "./bot-memory";
import { BOT_DUEL_HISTORY, recentOccupancies } from "./bot-repetition";
import { nextPromotionThreat } from "./bot-promotion";
import { stylePlan, type BotStyle } from "./bot-style";
export { BOT_STYLES, isBotStyle, type BotStyle } from "./bot-style";
import { structurePlan, type Structure } from "./pawn-structure";
import { defaultDevelopment, developmentPlan, type Development } from "./development";
import { cagePlan, centralSquares, chooseEscortPlan, duckBlocks, escortProgress, positionalPlan, queenEndgame, queenSiege, teamEndgame, isSiegeMode, type SiegeMode } from "./strategy";
import { exactEndgame, tableFor, tablePosition, attacksRemaining, winningAttack } from "./endgame-table";
import { Board } from "./board";
import { applyMoveOutcome, nextPlayer, type EngineGame } from "./engine";
import { equals, posKey } from "./math";
import { attackAfterMove } from "./moves";
import { hasMatingMaterial, squareColor } from "./mating-material";
import {
  defaultScoring, isInCheck, isSquareAttacked, kingUnderAttack, pieceAttacks, playersInCheck,
  type GameRules, type ScoringPieceKind,
} from "./rules";
import { displayMs } from "./time";
import type { BoardSnapshot, GameResult, HistoryEntry, HistoryMoveEntry, Move, Piece, PieceKind, Position, TimeState } from "./types";

export const BOT_LEVELS = {
  aleatorio: { number: 1, label: "Nível 1", depth: 0, nodes: 0, ms: 100 },
  capturador: { number: 2, label: "Nível 2", depth: 1, nodes: 180, ms: 250 },
  tatico: { number: 3, label: "Nível 3", depth: 2, nodes: 1200, ms: 650 },
  estrategista: { number: 4, label: "Nível 4", depth: 4, nodes: 7000, ms: 1800 },
  mestre: { number: 5, label: "Nível 5", depth: 5, nodes: 7000, ms: 1800 },
  stockfish: { label: "Stockfish", ms: 1000 },
} as const;

export type BotLevel = keyof typeof BOT_LEVELS;
export type NativeBotLevel = Exclude<BotLevel, "stockfish">;

/** IDs antigos continuam válidos em jogos salvos e nos clientes externos. */
export function parseBotLevel(value: unknown): BotLevel | undefined {
  if (isBotLevel(value)) return value;
  return (Object.keys(BOT_LEVELS) as BotLevel[]).find(level =>
    level !== "stockfish" && BOT_LEVELS[level].number === value);
}

export function defaultBotMs(level: BotLevel): number {
  return hasDeepSearch(level) ? DEFAULT_STRATEGIST_MS : BOT_LEVELS[level].ms;
}

export function hasDeepSearch(level: unknown): boolean {
  return level === "estrategista" || level === "mestre";
}

export const DEFAULT_STRATEGIST_MS = 10_000;
export const BOT_HISTORY_TURNS = 8;

export function botHistoryLength(players: number): number {
  return players === 2 ? BOT_DUEL_HISTORY : players * BOT_HISTORY_TURNS;
}

export const MAX_BOT_MS = 60_000;
export const STRATEGIST_NODE_LIMITS = [120, 950, 7000, 20_000] as const;
export type StrategistNodeLimit = typeof STRATEGIST_NODE_LIMITS[number];

export function isStrategistNodeLimit(value: unknown): value is StrategistNodeLimit {
  return STRATEGIST_NODE_LIMITS.some((limit) => limit === value);
}

export function isBotBudget(value: unknown): value is number {
  return typeof value === "number" && value >= 100 && value <= MAX_BOT_MS && value % 50 === 0;
}

export interface ReserveBotConfig {
  level: BotLevel;
  style?: BotStyle;
  thinkMs?: number;
  maxNodes?: StrategistNodeLimit;
}

export function reserveBotThinkMs(config: ReserveBotConfig): number {
  return config.thinkMs ?? BOT_LEVELS[config.level].ms;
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
  // Só até a busca conseguir avaliar também a resposta do defensor.
  firstPlyBonus?: number;
  escapes?: number;
  deepEscape?: boolean;
  // O cerco só influencia a escolha com a resposta do defensor avaliada.
  siege?: number;
  cageExits?: number;
  repetition?: number;
  matePlan?: { queenPos: Position; finishes: Map<string, Position> };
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
  /** Memória limitada de uma única vaga, opcional nos níveis 4 e 5. */
  memory?: BotMemory;
  /** Observa a primeira avaliação dos candidatos para simular respostas alternativas. */
  onCandidate?: (move: BotMove, score: number) => void;
  style?: BotStyle;
  /** Estimativa experimental de conversão em 8⁴, aplicada apenas na raiz. */
  queenValue?: ((own: Position, queen: Position, enemy: Position, stats?: number[]) => number) & { territory?: boolean };
  /** Configuração de avaliação para comparação de finais 4D. */
  mate4d?: "atual" | "ordem" | "canto" | "fugas" | "combinado" | "pressao" | "forcado" | "tres" | SiegeMode;
  /** Perfil experimental para a bancada 4D. A continuidade é por vaga. */
  escort?: { previousPawn?: number };
  /** Sobrescreve a avaliação de meio-jogo na bancada. */
  development?: Development | false;
  structure?: Structure | false;
  maxMs?: number;
  maxNodes?: number;
  random?: () => number;
  /** Nos níveis 4 e 5, usa o prazo para controlar o aprofundamento. */
  timed?: boolean;
  onDepth?: (depth: number, nodes: number) => void;
}

export interface BotDecision {
  reused?: { scores: number; hints: number };
  move: BotMove | null;
  nodes: number;
  depth: number;
  escortPawn?: number;
  /** Defesas legais verificadas na primeira resposta ao mate forçado. */
  mateReplies?: number;
  forcedMateIn?: number;
}

export function chooseBotMove(position: BotPosition, level: BotLevel, options: BotOptions = {}): BotDecision {
  if (level === "stockfish") throw new Error("Stockfish exige um executor UCI.");
  const profile = BOT_LEVELS[level];
  const deadline = Date.now() + (options.maxMs ?? profile.ms);
  const game = stateFrom(position);
  const root = game.board.currentPlayer;
  const duel = !game.board.teams && (game.board.duckChess ? duckOpponents(game).length === 1 : game.board.numPlayers === 2);
  const positional = profile.depth > 1;
  const master = level === "mestre";
  const centers = master || (game.board.teams && positional) ? centralSquares(game.board) : null;
  const guideEndgame = hasDeepSearch(level) && duel && game.board.d === 2 &&
    !game.board.duckChess && game.rules.victory === "lastKing";
  const random = options.random ?? Math.random;
  const timed = hasDeepSearch(level) && options.timed;
  const maxDepth = timed ? 32 : profile.depth;
  const maxNodes = options.maxNodes ?? (timed ? Infinity : profile.nodes);
  const values = defaultScoring(game.board.d).capture;
  const scoreGame = game.rules.victory === "score" && !game.board.duckChess;
  const style = hasDeepSearch(level) && !game.board.duckChess && !scoreGame ? options.style : undefined;
  const customStyle = style && style !== "equilibrado" ? style : undefined;
  const development = !customStyle && master && !game.board.duckChess && !scoreGame &&
    (options.development ?? defaultDevelopment(game.board, maxNodes));
  const guideTeams = master && game.board.d === 4 && !game.board.duckChess && !scoreGame &&
    new Set(game.board.teams).size === 2;
  // Com dois times, os saldos das equipes também são opostos.
  const alphaBeta = duel || guideTeams;
  // Cada preferência foi validada separadamente contra o mesmo defensor.
  const mate4d = options.mate4d ?? (game.board.sizes.every(n => n === 6) ? "apoio"
    : maxNodes === 950 && game.board.sizes.every(n => n === 8) ? "contato" : "tres");
  const guide = isSiegeMode(mate4d);
  const three = mate4d === "tres" || guide;
  const forceMate = mate4d === "forcado" || three;
  const guide4d = master && game.board.d === 4 && !game.board.duckChess && !scoreGame && mate4d !== "atual";
  const escort = guideTeams && options.escort && !playersInCheck(game.board).some(p => game.board.allied(p, root)) &&
    chooseEscortPlan(game.board, root, options.escort.previousPawn);
  const recentQuietMoves: HistoryMoveEntry[] = [];
  if (guideTeams) {
    const start = Math.max(0, position.history.length - game.board.numPlayers * BOT_HISTORY_TURNS);
    for (let i = position.history.length - 1; i >= start; i--) {
      const entry = position.history[i];
      if (entry.type !== "move" || entry.captured || entry.promoted || entry.checkmate != null) break;
      if (entry.player === root) recentQuietMoves.push(entry);
      if (recentQuietMoves.length === BOT_HISTORY_TURNS) break;
    }
  }
  const recent = position.history.filter((entry): entry is HistoryMoveEntry => entry.type === "move" && entry.player === root).slice(-3);
  let nodes = 0;
  // Refutações silenciosas reaproveitadas na mesma distância da raiz.
  // A identidade só orienta a ordem; todo lance ainda passa pelo gerador legal.
  const cutoffMoves: (string | undefined)[] = [];
  const orderCutoffs = (timed || master) && duel && !game.board.duckChess;
  const tacticalSearch = orderCutoffs && !scoreGame;
  const table = tacticalSearch ? new Map<string, SearchEntry>() : null;
  const tacticalLeaves = tacticalSearch ? new Map<string, SearchEntry>() : null;
  const moveKey = (move: BotMove) => posKey(move.from) + ">" + posKey(move.to) + ":" + (move.promotionKind ?? "");

  function value(kind: PieceKind | null): number {
    if (kind === "king") return 35;
    if (kind === "joker") return 4;
    return values[kind as ScoringPieceKind] ?? 0;
  }

  // Compare exércitos inteiros na raiz, antes de simular qualquer troca.
  // Uma peça menor de desvantagem já justifica assegurar o empate.
  const playForMate = !scoreGame && !game.board.duckChess && profile.depth > 0 && hasMaterialToCompete();

  const rootPieces = master && duel && !scoreGame && !game.board.duckChess && !game.board.inertPlayers.size
    ? [...game.board.iterPieces("players")] : [];
  const activePieces = rootPieces.length;
  const walls = game.board.hasWalls;
  // Só altere o valor das trocas que entram numa tabela de finais livres.
  const inspectTrades = activePieces > 3 && !walls && !!tableFor(game.board, "queen");
  // Em 4D livre, rei e dama já têm uma busca própria de mate em até três.
  const simpleQueen = !walls && game.board.d === 4 && activePieces === 3 &&
    rootPieces.some(([, p]) => p.kind === "queen");
  const cage = playForMate && activePieces >= 3 && activePieces <= 5 && !simpleQueen
    ? cagePlan(game.board, root) : undefined;
  const repetition = (cage || (simpleQueen && playForMate))
    ? recentOccupancies(game.board, position.history) : undefined;
  const assessPromotionReply = master && game.board.numPlayers > 2 && !scoreGame && !game.board.duckChess;

  // O tabuleiro inclui o turno, roque, en passant, peões, coringas e inertes
  // em dynamicSearchKey(). As paredes ficam no contexto, uma vez por busca.
  const memory = hasDeepSearch(level) && !game.board.duckChess && options.memory
    ? options.memory.begin(JSON.stringify([
        root, level, style, guide4d ? mate4d : null, playForMate, inspectTrades, tacticalSearch, position.rules, position.time.flagged,
        position.board.sizes, position.board.turnOrder, position.board.teams,
        position.board.promotions, position.board.promotionOptions, game.board.wallKeys(),
      ]))
    : undefined;
  function positionKey(state: EngineGame) {
    const scores = scoreGame ? state.scores.join(",") : "";
    return `${state.lastMover}/${state.eliminated.join(",")}/${scores}/${state.board.dynamicSearchKey()}`;
  }

  function hasMaterialToCompete(): boolean {
    const board = game.board;
    const team = (player: number) => board.teams?.[player] ?? player;
    const material = new Map<number, number>();
    for (const [, piece] of board.iterPieces("players")) {
      const p = piece.player;
      if (p < 0 || board.inertPlayers.has(p) || game.eliminated.includes(p) || game.time.flagged[p]) continue;
      const side = team(p);
      material.set(side, (material.get(side) ?? 0) + value(piece.kind));
    }
    const own = material.get(team(root)) ?? 0;
    return own + 3 > Math.max(...material.values());
  }

  // Sem mate garantido, a dama ou amazona ainda pode explorar um erro
  // futuro. Metade do valor preserva o incentivo de eliminar uma ameaça
  // equivalente antes que ela possa dar mate.
  function tradeScore(state: EngineGame, ply: number): number[] | undefined {
    if (!inspectTrades || state.result) return;
    const last = state.history[0];
    if (last?.type !== "move" || !last.captured) return;
    const position = tablePosition(state.board);
    if (!position) return;
    const { table, attacker, k, q, d } = position;
    const attacking = state.board.currentPlayer === attacker;
    const remaining = attacking ? winningAttack(state.board, table, k, q, d)?.attacks ?? Infinity
      : attacksRemaining(table, k, q, d);
    // A tabela também marca como escape a captura imediata da última peça.
    // Neste caso a partida acaba por material, sem chance de erro posterior.
    if (!attacking && remaining === Infinity && state.board.legalMoves(d, true).length) {
      return [0, 1].map(p => !playForMate ? 0 : p === root ? -4 : 4);
    }
    const score = remaining === Infinity ? value(table.kind) / 2 : WIN - ply - 2 * remaining + Number(attacking);
    return attacker === 0 ? [score, -score] : [-score, score];
  }

  // Examine as fugas reais mesmo se a busca só alcançar a primeira camada.
  // Uma captura que permite empate ou perde o apoio limita o bônus do cerco.
  function isolatedKingScore(state: EngineGame, score: number, candidate: Candidate): number {
    if (!cage || state.result) return score;
    const board = state.board;
    const defender = board.currentPlayer;
    const king = board.kingPos(defender);
    if (!king || [...board.iterPieces(defender)].length !== 1) return score;
    const replies = board.legalMoves(king);
    const pressure = cage(candidate.generated, replies);
    score += pressure;
    candidate.siege = 0.3 * pressure;
    candidate.cageExits = replies.length;
    if (!replies.some(m => m.captures)) return score;
    const before = new Set(playersInCheck(board));
    for (const reply of replies) {
      if (!reply.captures) continue;
      const next = advance(state, { from: king, to: reply.to, generated: reply }, before);
      const value = tradeScore(next, 2) ?? evaluate(next, 2);
      score = Math.min(score, value[root]);
    }
    return score;
  }

  function center(board: Board, pos: Position): number {
    return pos.reduce((sum, x, axis) => sum + 1 - Math.abs(2 * x / (board.sizes[axis] - 1) - 1), 0) / board.d;
  }

  function evaluate(state: EngineGame, ply: number): number[] {
    const board = state.board;
    const totals = Array<number>(board.numPlayers).fill(0);
    if (state.result) {
      if (state.result.type === "draw" && playForMate) {
        return totals.map((_, p) => board.allied(p, root) ? -4 : 4);
      }
      const winner = state.result.type === "draw" ? null : state.result.winner;
      return totals.map((_, p) => winner === null ? 0 : board.allied(p, winner) ? WIN - ply : ply - WIN);
    }
    let piecesBesidesKings = 0;
    let obstacles = board.hasWalls;
    const pieces: [Position, Piece][] = [];
    for (const [pos, piece] of board.iterPieces("players")) {
      if (piece.player < 0 || board.inertPlayers.has(piece.player) || state.eliminated.includes(piece.player)) {
        obstacles = true;
        continue;
      }
      if (piece.kind !== "king") piecesBesidesKings++;
      if (centers || playForMate) pieces.push([pos, piece]);
      const material = piece.kind === "joker"
        ? 1 + 0.75 * Math.min(15, value(board.jokerPattern(piece.player)))
        : value(piece.kind);
      let bonus = 0;
      if (positional && piece.kind !== "king") {
        bonus += center(board, pos) * (master ? (piece.kind === "knight" ? 0.58 : 0.18) : (piece.kind === "pawn" ? 0.28 : 0.55));
        const plane = board.promotions[piece.player];
        if (piece.kind === "pawn" && plane) {
          bonus += 0.6 / Math.abs(plane.value - pos[plane.axis]);
        }
      }
      totals[piece.player] += material + bonus;
    }
    const teamEnding = guideTeams && pieces.length <= 12;
    if (teamEnding) teamEndgame(board, totals, pieces);
    if (centers) positionalPlan(board, totals, value, pieces, centers, master && !board.duckChess);
    if (guide4d && mate4d !== "ordem" && piecesBesidesKings === 1) {
      queenEndgame(board, pieces, totals, mate4d === "pressao" || forceMate ? "canto" : mate4d);
    }
    if (playForMate && piecesBesidesKings <= 8) {
      const own = pieces.filter(([, piece]) => board.allied(root, piece.player) && piece.kind !== "king");
      if (!own.length) totals[root] -= 6;
      // Mesmo no horizonte da busca, verifique se o próximo adversário
      // pode capturar legalmente a última peça que acompanha os reis.
      if (own.length === 1 && !board.allied(root, board.currentPlayer)) {
        const target = own[0][0];
        for (const [from, attacker] of board.iterPieces(board.currentPlayer)) {
          if (!pieceAttacks(board, attacker, from, target)) continue;
          if (board.legalMoves(from, true).some(m => equals(m.to, target))) {
            totals[root] -= 6;
            break;
          }
        }
      }
      if (own.length && !obstacles && pieces.length - piecesBesidesKings === 2) {
        const kinds = own.map(([, piece]) => piece.kind);
        const oneColor = own.every(([pos, piece]) => piece.kind === "bishop" && squareColor(pos) === squareColor(own[0][0]));
        if (oneColor || !hasMatingMaterial(board.d, kinds)) totals[root] -= 3;
      }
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
        if (!board.allied(player, current) && isSquareAttacked(board, king, current)) {
          if (master && duel) return totals.map((_, p) => p === current ? WIN - ply - 1 : ply + 1 - WIN);
          totals[player] -= 38;
        } else if (player === current && kingUnderAttack(board, player, king)) totals[player] -= 2;
      }
      if (board.teams) return teamRatings(state, totals);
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
      if (!board.teams && (state.eliminated.includes(player) || state.time.flagged[player])) totals[player] -= 250;
      if (positional && isInCheck(board, player)) {
        const immediate = board.teams && !board.allied(player, board.currentPlayer) &&
          isSquareAttacked(board, board.kingPos(player)!, board.currentPlayer);
        totals[player] -= immediate ? 32 : board.teams && !teamEnding ? 2 : 0.35;
      }
    }
    if (board.teams) return teamRatings(state, totals);
    return totals.map((total, player) => {
      let bestOpponent = -Infinity;
      for (let p = 0; p < totals.length; p++) {
        if (p !== player) bestOpponent = Math.max(bestOpponent, totals[p]);
      }
      return Math.max(-WIN / 2, Math.min(WIN / 2, total - bestOpponent));
    });
  }

  // Cada participante avalia a posição pública no próprio turno. Pontos
  // conquistados permanecem com o time mesmo após a eliminação do jogador.
  function teamRatings(state: EngineGame, totals: number[]): number[] {
    const teams = state.board.teams!;
    const sides = new Map<number, number>();
    for (const [p, team] of teams.entries()) {
      const out = state.eliminated.includes(p) || state.time.flagged[p];
      const contribution = out ? (scoreGame ? state.scores[p] : 0) : totals[p];
      sides.set(team, (sides.get(team) ?? 0) + contribution);
    }
    return teams.map(team => {
      let opponent = -Infinity;
      for (const [other, score] of sides) {
        if (team !== other) opponent = Math.max(opponent, score);
      }
      return Math.max(-WIN / 2, Math.min(WIN / 2, sides.get(team)! - opponent));
    });
  }

  function candidates(state: EngineGame, atRoot: boolean, tacticalOnly = false): Candidate[] {
    const { board } = state;
    const opponents = board.duckChess ? duckOpponents(state).filter(p => !board.allied(p, board.currentPlayer)) : [];
    const list: Candidate[] = [];
    const player = board.currentPlayer;
    for (const [from, piece] of board.iterPieces(player)) {
      for (const move of board.legalMoves(from, tacticalOnly)) {
        const capture = board.get(move.enPassant?.capturedAt ?? move.to);
        const plane = board.promotions[player];
        const promotions = piece.kind === "pawn" && plane && move.to[plane.axis] === plane.value
          ? board.promotionOptions[player] : [undefined];
        let places: (Position | undefined)[] = [undefined];
        if (board.requiresDuckPlacement(from, move.to)) {
          const next = capture?.kind === "king" ? opponents.find(p => p !== capture.player) : opponents[0];
          places = master && next !== undefined
            ? duckBlocks(board, piece, move, next, atRoot, random)
            : duckSquares(board, move, opponents, profile.depth === 0 ? 3 : 6, random);
        }
        for (const promotionKind of promotions) {
          for (const duckTo of places) {
            let preference = atRoot && positional && !capture && recent[recent.length - 1] &&
              equals(recent[recent.length - 1].to, from) &&
              recent.some((past) => equals(past.from, move.to)) ? -0.22 : 0;
            if (atRoot && !capture && recentQuietMoves.some(m => equals(m.from, from) && equals(m.to, move.to))) {
              preference -= 0.45;
            }
            if (atRoot && escort) preference += escortProgress(escort, move, piece);
            // O gerador já garante que o rei não pode ser recapturado.
            // O valor de 35 o fazia perder até para lances vazios no corte.
            const attackerCost = piece.kind === "king" && !board.duckChess && !duel ? 0 : value(piece.kind);
            const priority = (capture ? 2 * value(capture.kind) - 0.15 * attackerCost : 0)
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
    // Em equipes o gerador já protege o próprio rei. Antes de limitar a
    // largura, preserve também defesas de aliados em xeque.
    if (master && board.teams && !board.duckChess && list.length > width(state, atRoot)) {
      const threatened: Position[] = [];
      for (const p of board.turnOrder) {
        if (p === player || !board.allied(player, p) || board.inertPlayers.has(p) || state.eliminated.includes(p)) continue;
        const king = board.kingPos(p);
        if (king && kingUnderAttack(board, p, king)) threatened.push(king);
      }
      for (const candidate of threatened.length ? list : []) {
        if (Date.now() >= deadline) {
          if (atRoot) break;
          throw LIMIT;
        }
        const piece = board.get(candidate.from)!;
        const after = attackAfterMove(board, piece, candidate.generated);
        if (threatened.some(king => !kingUnderAttack(board, player, king, after))) candidate.priority += 24;
      }
    }
    if (atRoot && customStyle && Date.now() < deadline) {
      const plan = stylePlan(board, customStyle);
      if (plan) {
        for (const candidate of list) {
          if (Date.now() >= deadline) break;
          if (candidate.promotionKind) continue;
          const bonus = plan(candidate.generated, board.get(candidate.from)!);
          candidate.priority += bonus;
          candidate.preference += bonus;
        }
      }
    }
    if (atRoot && development && Date.now() < deadline) {
      const plan = developmentPlan(board, centers!, development);
      if (plan) {
        for (const candidate of list) {
          if (Date.now() >= deadline) break;
          if (!candidate.quiet) continue;
          const bonus = plan(candidate.generated, board.get(candidate.from)!);
          candidate.priority += bonus;
          candidate.preference += bonus;
        }
      }
    }
    if (atRoot && master && options.structure && !board.duckChess && !scoreGame && Date.now() < deadline) {
      const plan = structurePlan(board, options.structure);
      if (plan) {
        for (const candidate of list) {
          if (Date.now() >= deadline) break;
          if (candidate.promotionKind) continue;
          const bonus = plan(candidate.generated, board.get(candidate.from)!);
          candidate.priority += bonus;
          candidate.preference += bonus;
        }
      }
    }
    if (guide4d && atRoot) {
      // Um rei isolado só pode fugir ou capturar. Antecipe xeques diretos
      // antes do corte de largura e confirme o resultado no motor de regras.
      const next = nextPlayer(state, player);
      const king = !board.allied(player, next) && board.kingPos(next);
      if (king && [...board.iterPieces(next)].length === 1) {
        const evaluator = options.queenValue && board.sizes.every(n => n === 8) ? options.queenValue : undefined;
        const plan = duel && (mate4d === "pressao" || forceMate) &&
          queenSiege(board, player, king, forceMate, guide ? { history: position.history, mode: mate4d } : undefined, evaluator?.territory);
        const estimate = plan && evaluator;
        const queen = estimate && [...board.iterPieces(player)].find(([, p]) => p.kind === "queen")?.[0];
        for (const candidate of list) {
          if (Date.now() >= deadline) break;
          const piece = board.get(candidate.from)!;
          if (plan) {
            const { priority, firstPlyBonus, matePlan, escapes, deepEscape, siege, stats } = plan(candidate.generated, piece)!;
            candidate.priority += priority;
            candidate.firstPlyBonus = firstPlyBonus;
            candidate.matePlan = matePlan;
            candidate.escapes = escapes;
            candidate.siege = siege;
            candidate.deepEscape = deepEscape;
            if (estimate && queen && escapes) {
              const own = piece.kind === "king" ? candidate.to : board.kingPos(player)!;
              const probability = estimate(own, piece.kind === "queen" ? candidate.to : queen, king, stats);
              candidate.preference += 0.15 * Math.log1p(100 * probability);
            }
          } else {
            const moved = candidate.promotionKind ? { ...piece, kind: candidate.promotionKind } : piece;
            if (pieceAttacks(board, moved, candidate.to, king, attackAfterMove(board, piece, candidate.generated))) {
              candidate.priority += 30;
            }
          }
        }
      }
    }
    return list;
  }

  function advance(state: EngineGame, move: BotMove & { generated?: Move }, checkBefore: ReadonlySet<number>): EngineGame {
    if (nodes >= maxNodes || Date.now() >= deadline) throw LIMIT;
    nodes++;
    return childOf(state, move, checkBefore);
  }

  // A geometria só propõe o plano. Verifique cada resposta sem corte de
  // largura, usando o mesmo orçamento e as mesmas regras da busca principal.
  function verifyMate(state: EngineGame, plan: NonNullable<Candidate["matePlan"]>): number {
    const board = state.board;
    const king = board.kingPos(board.currentPlayer)!;
    const replies = board.legalMoves(king);
    if (nodes + 2 * replies.length > maxNodes) return 0;
    const before = new Set(playersInCheck(board));
    for (const reply of replies) {
      const target = plan.finishes.get(posKey(reply.to));
      if (!target || reply.captures) return 0;
      const next = advance(state, reply, before);
      if (next.result) return 0;
      const generated = next.board.legalMoves(plan.queenPos).find(move => equals(move.to, target));
      if (!generated) return 0;
      const finish = { from: plan.queenPos, to: target, generated };
      const { result } = advance(next, finish, new Set(playersInCheck(next.board)));
      if (result?.type !== "checkmate" || result.winner !== root) return 0;
    }
    return replies.length;
  }

  // No duelo de rei e dama contra rei, basta uma continuação vencedora
  // por defesa. Uma única fuga sem prova invalida a preparação inteira.
  function verifyMateInThree(state: EngineGame): number {
    const board = state.board;
    const replies = board.legalMoves(board.kingPos(board.currentPlayer)!);
    if (nodes + 2 * replies.length > maxNodes) return 0;
    const before = new Set(playersInCheck(board));
    for (const reply of replies) {
      if (reply.captures) return 0;
      const next = advance(state, reply, before);
      if (next.result) return 0;
      const plan = queenSiege(next.board, root, reply.to, true);
      if (!plan) return 0;
      const checks = new Set(playersInCheck(next.board));
      let won = false;
      for (const [from, piece] of next.board.iterPieces(root)) {
        for (const generated of next.board.legalMoves(from)) {
          if (Date.now() >= deadline) throw LIMIT;
          const line = plan(generated, piece, true);
          if (!line?.mateNow && !line?.matePlan) continue;
          const child = advance(next, { ...generated, generated }, checks);
          if ((child.result?.type === "checkmate" && child.result.winner === root) ||
              (!child.result && line.matePlan && verifyMate(child, line.matePlan))) {
            won = true;
            break;
          }
        }
        if (won) break;
      }
      if (!won) return 0;
    }
    return replies.length;
  }

  // Com paredes ou apoio, a casa de mate pode estar em qualquer eixo.
  // A seleção de tentativas é heurística. A prova cobre todas as respostas
  // do rei, inclusive capturas, e confirma cada mate no motor oficial.
  function verifyCage(state: EngineGame, stop: number): number {
    const board = state.board;
    const defender = board.currentPlayer;
    const replies = board.legalMoves(board.kingPos(defender)!);
    if (nodes + 2 * replies.length > stop) return 0;
    const before = new Set(playersInCheck(board));
    for (const reply of replies) {
      if (nodes >= stop) return 0;
      const next = advance(state, { ...reply, generated: reply }, before);
      if (next.result) return 0;
      const b = next.board;
      const checks = new Set(playersInCheck(b));
      let won = false;
      for (const [from, piece] of b.iterPieces(root)) {
        for (const move of b.legalMoves(from)) {
          if (nodes >= stop) return 0;
          if (Date.now() >= deadline) throw LIMIT;
          const ov = attackAfterMove(b, piece, move);
          if (!pieceAttacks(b, piece, move.to, reply.to, ov) &&
              !kingUnderAttack(b, defender, reply.to, ov)) continue;
          const child = advance(next, { ...move, generated: move }, checks);
          if (child.result?.type === "checkmate" && child.result.winner === root) {
            won = true;
            break;
          }
        }
        if (won) break;
      }
      if (!won) return 0;
    }
    return replies.length;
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
    if (!hasDeepSearch(level) || state.result || board.duckChess || last?.type !== "move" ||
        !last.captured || board.allied(last.player, player) || isInCheck(board, player)) return best;
    if (alphaBeta && (board.allied(player, root) ? best[root] >= beta : best[root] <= alpha)) return best;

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
      if (alphaBeta && (board.allied(player, root) ? best[root] >= beta : best[root] <= alpha)) break;
    }
    return best;
  }

  function quiescence(state: EngineGame, ply: number, left: number, alpha: number, beta: number): number[] {
    const board = state.board;
    const player = board.currentPlayer;
    const exact = tradeScore(state, ply);
    if (exact) return exact;
    if (state.result || left === 0) return evaluate(state, ply);
    const key = tacticalLeaves ? `${ply}/${left}/${positionKey(state)}` : "";
    const entry = tacticalLeaves?.get(key);
    if (entry && (entry.bound === "exact" || (entry.bound === "lower" && entry.score[root] >= beta) ||
        (entry.bound === "upper" && entry.score[root] <= alpha))) return entry.score;
    const initialAlpha = alpha;
    const initialBeta = beta;
    const stand = evaluate(state, ply);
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
    const score = best ?? stand;
    if (tacticalLeaves) {
      if (tacticalLeaves.size >= 24_000 && !entry) tacticalLeaves.delete(tacticalLeaves.keys().next().value!);
      tacticalLeaves.set(key, { depth: left, score, move: "",
        bound: score[root] <= initialAlpha ? "upper" : score[root] >= initialBeta ? "lower" : "exact" });
    }
    return score;
  }

  function search(state: EngineGame, depth: number, ply: number, alpha: number, beta: number): number[] {
    if (depth === 0 || state.result) {
      return tacticalSearch ? quiescence(state, ply, 4, alpha, beta) : evaluateReplies(state, ply, alpha, beta);
    }
    const exact = tradeScore(state, ply);
    if (exact) return exact;
    // O ply faz parte da chave porque a pontuação de mate depende da distância da raiz.
    // As regras, os planos de promoção e os jogadores sinalizados são fixos por busca.
    const position = table || memory ? positionKey(state) : "";
    const key = table ? `${ply}/${position}` : "";
    const entry = table?.get(key);
    if (entry && entry.depth >= depth &&
        (entry.bound === "exact" || (entry.bound === "lower" && entry.score[root] >= beta) ||
         (entry.bound === "upper" && entry.score[root] <= alpha))) return entry.score;
    const saved = memory?.previous(position);
    // Em duelos completos, só reutilize um valor da mesma profundidade.
    // O lance da raiz sempre recebe de novo os ajustes de estilo e histórico.
    const cached = saved?.result;
    if (memory && tacticalSearch && cached?.depth === depth &&
        (cached.bound === "exact" || (cached.bound === "lower" && cached.score[root] >= beta) ||
         (cached.bound === "upper" && cached.score[root] <= alpha))) {
      memory.stats.scores++;
      return cached.score;
    }
    const initialAlpha = alpha;
    const initialBeta = beta;
    const player = state.board.currentPlayer;
    const cutoffIndex = ply * state.board.numPlayers + player;
    const cutoff = orderCutoffs ? cutoffMoves[cutoffIndex] : undefined;
    const moves = candidates(state, false);
    if (moves.length === 0) return evaluate(state, ply);
    if (cutoff || entry || saved) {
      for (const move of moves) {
        const key = moveKey(move);
        if (move.quiet && key === cutoff) move.priority += 1.4;
        if (key === entry?.move) move.priority += WIN;
        else if (!entry && memory && key === saved?.move) {
          move.priority += 1.4;
          memory.stats.hints++;
        }
      }
    }
    moves.sort((a, b) => b.priority - a.priority);
    const checkBefore = new Set(playersInCheck(state.board));
    let best: number[] | undefined;
    let bestMove = moves[0];
    let prediction: EngineGame | undefined;
    // Para um aliado, prever só uma decisão local. Não construir uma
    // sequência que dependa de ele seguir o plano do bot da raiz.
    const allyTurn = player !== root && state.board.allied(root, player);
    for (const move of moves.slice(0, width(state))) {
      const next = advance(state, move, checkBefore);
      const ratings = allyTurn ? evaluate(next, ply + 1) : search(next, depth - 1, ply + 1, alpha, beta);
      if (!best || ratings[player] > best[player]) {
        best = ratings;
        bestMove = move;
        if (allyTurn) prediction = next;
      }
      // A resposta local do aliado precisa ser escolhida antes do corte.
      if (alphaBeta && !allyTurn) {
        if (player === root) alpha = Math.max(alpha, best[root]);
        else beta = Math.min(beta, best[root]);
        if (alpha >= beta) {
          if (orderCutoffs && move.quiet) cutoffMoves[cutoffIndex] = moveKey(move);
          break;
        }
      }
    }
    if (prediction && depth > 1) return search(prediction, depth - 1, ply + 1, alpha, beta);
    if (memory && best) {
      const move = moveKey(bestMove);
      // O valor de mate depende da distância da raiz. Em equipes ou buscas
      // seletivas, as escolhas dos outros jogadores também podem mudar.
      const result: SearchEntry | undefined = tacticalSearch && Math.abs(best[root]) < WIN / 2
        ? { depth, move, score: best,
            bound: best[root] <= initialAlpha ? "upper" : best[root] >= initialBeta ? "lower" : "exact" }
        : undefined;
      memory.remember(position, move, result);
    }
    if (table && best && (!entry || entry.depth <= depth)) {
      if (table.size >= 24_000 && !entry) table.delete(table.keys().next().value!);
      table.set(key, { depth, score: best, move: moveKey(bestMove),
        bound: best[root] <= initialAlpha ? "upper" : best[root] >= initialBeta ? "lower" : "exact" });
    }
    return best!;
  }

  if (game.result) return { move: null, nodes: 0, depth: 0 };
  if (master && duel && !scoreGame && (game.board.d === 3 || (guide4d && forceMate))) {
    const exact = exactEndgame(game.board, deadline);
    if (exact) {
      const { move: { from, to }, attacks } = exact;
      return { move: { from, to }, nodes: 0, depth: Math.max(1, 2 * attacks - 1),
        forcedMateIn: attacks >= 2 ? attacks : undefined };
    }
  }
  const candidatesAtRoot = candidates(game, true);
  if (candidatesAtRoot.length === 0) return { move: null, nodes: 0, depth: 0 };
  const rootKey = memory ? positionKey(game) : "";
  const previous = memory?.previous(rootKey);
  if (memory && previous) {
    const legal = candidatesAtRoot.find(move => moveKey(move) === previous.move);
    if (legal) {
      legal.priority += 1.4;
      memory.stats.hints++;
    }
  }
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
          if (move.matePlan && !state.result) {
            const mateReplies = verifyMate(state, move.matePlan);
            if (mateReplies) return { move: { from: move.from, to: move.to }, nodes, depth: 3, mateReplies, forcedMateIn: 2 };
          }
          const exact = tradeScore(state, 1);
          const rating = exact?.[root] ?? isolatedKingScore(state,
            evaluate(state, 1)[root] + move.preference + (move.firstPlyBonus ?? 0), move);
          if (repetition && !state.result && move.quiet && !move.generated.castling) {
            move.repetition = repetition(state.board);
          }
          let score = rating;
          if (Math.abs(rating) < WIN / 2) {
            score -= move.repetition ?? 0;
            // A partir da segunda camada, a busca joga a resposta real.
            if (assessPromotionReply && !state.result) {
              score -= nextPromotionThreat(state.board, root, value);
            }
          }
          options.onCandidate?.(move, score);
          branches.push({ move, state, score });
          if (score > bestScore) {
            best = move;
            bestScore = score;
          }
          if ((guide4d || cage) && state.result?.type === "checkmate" && game.board.allied(root, state.result.winner)) break;
        }
      } else {
        branches.sort((a, b) => b.score - a.score);
        // Reserve a maior parte da busca para a avaliação normal. Mate
        // imediato e afogamento já foram decididos no primeiro lance.
        if (depth === 2 && cage && bestScore < WIN / 2) {
          const stop = Math.min(maxNodes, nodes + Math.min(120, Math.floor(maxNodes / 6)));
          const attempts = branches.filter(b => b.move.cageExits)
            .sort((a, b) => a.move.cageExits! - b.move.cageExits!).slice(0, 4);
          for (const { move, state } of attempts) {
            const mateReplies = verifyCage(state, stop);
            if (mateReplies) return { move: { from: move.from, to: move.to, promotionKind: move.promotionKind },
              nodes, depth: 3, mateReplies, forcedMateIn: 2 };
          }
        }
        // Preserve a resposta da profundidade 2 se o orçamento acabar.
        if (depth === 3 && guide4d && three) {
          // Um rei que consegue ficar a dois passos de todas as bordas
          // ainda estará no interior no terceiro ataque. O lance continua
          // na busca normal, mas não ocupa uma das quatro tentativas.
          const attempts = branches.filter(b => b.move.escapes && !b.move.deepEscape && !b.state.result)
            .sort((a, b) => a.move.escapes! - b.move.escapes!).slice(0, 4);
          for (const { move, state } of attempts) {
            const mateReplies = verifyMateInThree(state);
            if (mateReplies) return { move: { from: move.from, to: move.to }, nodes, depth: 5, mateReplies, forcedMateIn: 3 };
          }
        }
        let iterationMove = best;
        for (const branch of branches) {
          const preference = branch.move.preference + (branch.move.siege ?? 0);
          const penalty = branch.move.repetition ?? 0;
          const alpha = alphaBeta ? iterationBest - preference : -Infinity;
          const rating = search(branch.state, depth - 1, 1, alpha, Infinity)[root];
          const score = rating + preference - (Math.abs(rating) < WIN / 2 ? penalty : 0);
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
  if (memory && completeDepth) memory.remember(rootKey, moveKey(best));
  const { from, to, promotionKind, duckTo } = best;
  return { move: { from, to, promotionKind, duckTo }, nodes, depth: completeDepth,
    ...(memory ? { reused: memory.stats } : {}),
    ...(escort ? { escortPawn: escort.pawnId } : {}) };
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
  reserve?: true;
  level: BotLevel;
  style?: BotStyle;
  thinkMs?: number;
  maxNodes?: StrategistNodeLimit;
}
