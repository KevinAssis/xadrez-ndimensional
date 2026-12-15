import type { Board } from "./board";
import { equals, posKey } from "./math";
import { VARIANT_KINDS, type Move, type Piece, type PieceKind, type Position } from "./types";
import { VARIANT_CAPTURE_POINTS } from "./piece-catalog";
import { isVariantKind, variantDestinations } from "./variant-moves";

/**
 * Regras de xeque/xeque-mate/vitória (2026-11).
 *
 * - 2 jogadores = sempre regras clássicas: o jogador da vez não pode terminar
 *   a jogada com o próprio rei em xeque; rei em xeque sem defesa legal =
 *   xeque-mate (vitória imediata); stalemate (sem xeque, sem lances) = empate.
 * - 3+ jogadores: mesma regra do rei próprio, mas um rei pode ficar em xeque
 *   até o turno do dono (os demais continuam jogando) e **capturar o rei é
 *   legal** — captura de rei = xeque-mate na hora.
 *
 * Xeque = rei atacado por qualquer peça de qualquer outro jogador (inertes
 * não atacam). "Xeque novo" de um lance = jogador que NÃO estava em xeque
 * antes e passou a estar depois; os pontos vão para quem FEZ o xeque.
 */

/** Critério de vitória: último jogador com rei vivo ou maior pontuação. */
export type VictoryMode = "lastKing" | "score";
/** Destino das peças (não-rei) de quem sai do jogo com `pieceFate`.
 * - `remove`: peças desaparecem do tabuleiro.
 * - `inert`: peças ficam inertes (bloqueiam, não se movem, não atacam,
 *   podem ser capturadas).
 */
export type PieceFate = "remove" | "inert";
/**
 * Xeque parado (3+): turno chega com o rei do jogador em xeque e nenhum
 * lance legal para defender. (2p é fixo `eliminate` — xeque-mate clássico.)
 * - `eliminate`: rei removido como se capturado; o jogador sai do jogo.
 * - `capture`: rei removido como se capturado (em `score`, o destino do
 *   jogador sem rei fica a cargo da regra `kingless`; em `lastKing` equivale a `eliminate`).
 * - `pass`: turno passa; o rei continua em xeque.
 */
export type StaleCheckRule = "eliminate" | "capture" | "pass";
/**
 * Destino do jogador sem rei (a perda do rei — captura física ou xeque
 * parado que elimina — em modo `score`):
 * - `eliminate` (padrão): o jogador sai do jogo (peças removidas/inertes).
 * - `continue`: o jogador continua no jogo sem rei — move suas peças
 *   normalmente, porém com o multiplicador de penalidade (`kinglessMultiplier`).
 * Só vale em `score`; em `lastKing` é ignorado (sempre equivale a `eliminate`).
 */
export type KinglessRule = "eliminate" | "continue";

/** Kinds que pontuam captura (captura de rei = evento de xeque-mate, não
captura; parede não pode ser capturada). */
export type ScoringPieceKind = Exclude<PieceKind, "king" | "wall" | "duck">;
export const SCORING_KINDS: readonly ScoringPieceKind[] = [
  "pawn",
  "knight",
  "bishop",
  "rook",
  "unicorn",
  "balloon",
  "amazon",
  "queen",
  ...VARIANT_KINDS,
];

export interface ScoringSettings {
  /** Pontos por captura de peça de cada kind. */
  capture: Record<ScoringPieceKind, number>;
  /** Pontos por jogador que passa a estar em xeque por causa de um lance. */
  check: number;
  /** Bônus quando um único lance deixa 2+ jogadores em xeque (para o que fez). */
  multiCheck: number;
  /** Pontos pela remoção de um rei (captura ou regra de xeque parado). */
  checkmate: number;
  /** `score`: multiplicador dos pontos ganhos por jogador sem rei (1 = sem debuff). */
  kinglessMultiplier: number;
}

export interface GameRules {
  victory: VictoryMode;
  pieceFate: PieceFate;
  staleCheck: StaleCheckRule;
  /** Regra de destino do jogador sem rei (score). Padrão "eliminate". */
  kingless: KinglessRule;
  scoring: ScoringSettings;
}

/** Pontos fixos das peças "simples" (independentes da dimensão). */
export const BASE_CAPTURE = {
  pawn: 1,
  knight: 3,
  bishop: 3,
  rook: 5,
  unicorn: 6,
  balloon: 8,
} as const;

/**
 * Pontuação padrão por dimensão (2026-11). Rainha/amazona são a soma das
 * famílias de ataque simples que combinam, +1 de sinergia:
 * - rainha = torre + bispo + (d≥3: unicórnio) + (d=4: balão) + 1
 * - amazona = rainha + cavalo + 1
 * Xeque-mate = 2× o maior valor da tabela de captura (sempre relevante).
 * Resultados: 2D rainha 9 / amazona 13 / mate 26;
 *             3D rainha 15 / amazona 19 / mate 38;
 *             4D rainha 23 / amazona 27 / mate 54.
 */
export function defaultScoring(d: number = 2): ScoringSettings {
  const queen =
    BASE_CAPTURE.rook +
    BASE_CAPTURE.bishop +
    (d >= 3 ? BASE_CAPTURE.unicorn : 0) +
    (d === 4 ? BASE_CAPTURE.balloon : 0) +
    1;
  const amazon = queen + BASE_CAPTURE.knight + 1;
  const capture: Record<ScoringPieceKind, number> = {
    pawn: BASE_CAPTURE.pawn,
    knight: BASE_CAPTURE.knight,
    bishop: BASE_CAPTURE.bishop,
    rook: BASE_CAPTURE.rook,
    unicorn: BASE_CAPTURE.unicorn,
    balloon: BASE_CAPTURE.balloon,
    amazon,
    queen,
    ...VARIANT_CAPTURE_POINTS,
  };
  const max = Math.max(...SCORING_KINDS.map((k) => capture[k]));
  return {
    capture,
    check: 1,
    multiCheck: 2,
    checkmate: 2 * max,
    kinglessMultiplier: 1,
  };
}

export function defaultRules(d: number = 2): GameRules {
  return {
    victory: "lastKing",
    pieceFate: "remove",
    staleCheck: "eliminate",
    kingless: "eliminate",
    scoring: defaultScoring(d),
  };
}

/**
 * Versão leniente (migração de salvas antigas): campos ausentes → padrão
 * (da dimensão `d`); valores inválidos → padrão. Nunca lança.
 */
export function normalizeRules(raw: unknown, d: number = 2): GameRules {
  const base = defaultRules(d);
  if (typeof raw !== "object" || raw === null) return base;
  const o = raw as Record<string, unknown>;
  const victory: VictoryMode = o.victory === "score" ? "score" : "lastKing";
  const pieceFate: PieceFate = o.pieceFate === "inert" ? "inert" : "remove";
  const staleCheck: StaleCheckRule =
    o.staleCheck === "capture" || o.staleCheck === "pass"
      ? o.staleCheck
      : "eliminate";
  const kingless: KinglessRule =
    o.kingless === "continue" && victory === "score" ? "continue" : "eliminate";
  const sc = (
    typeof o.scoring === "object" && o.scoring !== null
      ? o.scoring
      : {}
  ) as Record<string, unknown>;
  const capRaw = (
    typeof sc.capture === "object" && sc.capture !== null
      ? sc.capture
      : {}
  ) as Record<string, unknown>;
  const capture = {} as Record<ScoringPieceKind, number>;
  for (const k of SCORING_KINDS) {
    const v = capRaw[k];
    capture[k] =
      typeof v === "number" && Number.isFinite(v) && v >= 0
        ? v
        : base.scoring.capture[k];
  }
  const num = (v: unknown, fallback: number): number =>
    typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : fallback;
  return {
    victory,
    pieceFate,
    staleCheck,
    kingless,
    scoring: {
      capture,
      check: num(sc.check, base.scoring.check),
      multiCheck: num(sc.multiCheck, base.scoring.multiCheck),
      checkmate: num(sc.checkmate, base.scoring.checkmate),
      kinglessMultiplier: num(
        sc.kinglessMultiplier,
        base.scoring.kinglessMultiplier
      ),
    },
  };
}

/**
 * Simula um lance nos cálculos de ataque: a peça saiu de `fromKey` e agora
 * ocupa `toKey` (dono = `player`). O kind da peça em `toKey` é irrelevante
 * para os cálculos dos adversários (só ocupação: bloqueia e é capturável).
 * `removeAt` (opcional) = casa removida neste lance (ex.: en passant — o
 * peão capturado sai do tabuleiro).
 */
export interface AttackOverride {
  fromKey: string;
  toKey: string;
  player: number;
  removeAt?: string;
  rookFrom?: string;
  rookTo?: string;
  jokerPattern?: PieceKind | null;
  liftDuck?: boolean;
}

function occAt(
  board: Board,
  pos: Position,
  ov: AttackOverride | null
): Piece | null {
  if (ov) {
    const k = posKey(pos);
    if (k === ov.toKey) return { kind: "king", player: ov.player };
    if (k === ov.rookTo) return { kind: "rook", player: ov.player };
    if (k === ov.fromKey || k === ov.rookFrom) return null;
    if (ov.removeAt && k === ov.removeAt) return null;
  }
  const occupant = board.get(pos);
  return ov?.liftDuck && occupant?.kind === "duck" ? null : occupant;
}

/**
 * Todas as casas estritamente entre `a` e `b` (colineares) estão vazias?
 * `b` deve estar alinhado com `a` (1..4 eixos, |Δ| iguais).
 */
function lineClear(
  board: Board,
  a: Position,
  b: Position,
  ov: AttackOverride | null
): boolean {
  let cur: number[] = a.map((v, i) => v + Math.sign(b[i] - v));
  while (cur.some((v, i) => v !== b[i])) {
    if (occAt(board, cur, ov) !== null) return false;
    for (let i = 0; i < cur.length; i++) {
      if (cur[i] !== b[i]) cur[i] += Math.sign(b[i] - cur[i]);
    }
  }
  return true;
}

/**
 * A peça em `from` ataca `target`? Geometria pura (sem o filtro de
 * "não deixar o rei próprio em xeque" — esse vive em `legalMovesFor`).
 */
export function pieceAttacks(
  board: Board,
  piece: Piece,
  from: Position,
  target: Position,
  ov: AttackOverride | null = null
): boolean {
  const d = board.d;
  const kind = piece.kind === "joker" && ov?.jokerPattern !== undefined && piece.player !== ov.player
    ? ov.jokerPattern
    : board.movementKind(piece);
  if (kind === "pawn") {
    const plane = board.promotions[piece.player];
    if (plane === null) return false;
    const a = plane.axis;
    const toward = Math.sign(plane.value - from[a]);
    if (!toward || target[a] - from[a] !== toward) return false;
    let hasLateral = false;
    for (let i = 0; i < d; i++) {
      if (i === a) continue;
      const steps = Math.abs(target[i] - from[i]);
      if (steps > 1) return false;
      if (steps === 1) hasLateral = true;
    }
    return hasLateral;
  }
  let dimensions = 0;
  let minSteps = Infinity;
  let maxSteps = 0;
  for (let i = 0; i < d; i++) {
    const steps = Math.abs(target[i] - from[i]);
    if (steps === 0) continue;
    dimensions++;
    if (steps < minSteps) minSteps = steps;
    if (steps > maxSteps) maxSteps = steps;
  }
  if (!dimensions) return false;
  if (kind === "king") return maxSteps === 1;
  if (dimensions === 2 && minSteps === 1 && maxSteps === 2 && (kind === "knight" || kind === "amazon")) return true;
  if (kind === "knight") return false;
  // Nas famílias deslizantes, só há obstáculo possível a partir de dois
  // passos. Adie a consulta ao catálogo até descartar os tipos comuns.
  switch (kind) {
    case "rook": if (dimensions !== 1) return false; break;
    case "bishop": if (dimensions !== 2) return false; break;
    case "unicorn": if (dimensions !== 3) return false; break;
    case "balloon": if (dimensions !== 4) return false; break;
    case "queen":
    case "amazon": break;
    default: {
      if (!isVariantKind(kind)) return false;
      const occupied = (pos: Position) => occAt(board, pos, ov);
      const targetPiece = occupied(target);
      if (targetPiece && targetPiece.player < 0) return false;
      for (const [to, use] of variantDestinations(board, kind, piece.player, from, occupied, target)) {
        if (use !== "quiet" && equals(to, target)) return true;
      }
      return false;
    }
  }
  return minSteps === maxSteps && (maxSteps === 1 || lineClear(board, from, target, ov));
}

/**
 * `pos` é atacada por alguma peça do jogador `byPlayer`? Jogadores inertes
 * não atacam. `ov` simula um lance (ver {@link AttackOverride}).
 */
export function isSquareAttacked(
  board: Board,
  pos: Position,
  byPlayer: number,
  ov: AttackOverride | null = null
): boolean {
  if (board.inertPlayers.has(byPlayer)) return false;
  for (const [p, piece] of board.iterPieces(byPlayer)) {
    if (ov) {
      const key = posKey(p);
      if (key === ov.fromKey || key === ov.toKey || key === ov.removeAt) continue;
    }
    if (pieceAttacks(board, piece, p, pos, ov)) return true;
  }
  return false;
}

/**
 * O rei de `victim` em `kingPos` é atacado por qualquer outro jogador
 * (inertes não atacam)?
 */
export function kingUnderAttack(
  board: Board,
  victim: number,
  kingPos: Position,
  ov: AttackOverride | null = null
): boolean {
  for (let p = 0; p < board.numPlayers; p++) {
    if (board.allied(p, victim)) continue;
    if (isSquareAttacked(board, kingPos, p, ov)) return true;
  }
  return false;
}

/** O jogador tem rei e ele está atacado por qualquer outro jogador? */
export function isInCheck(board: Board, player: number): boolean {
  if (board.duckChess) return false;
  const k = board.kingPos(player);
  return k !== null && kingUnderAttack(board, player, k);
}

/** Jogadores (com rei) que estão em xeque agora. */
export function playersInCheck(board: Board): number[] {
  const out: number[] = [];
  for (let p = 0; p < board.numPlayers; p++) {
    if (isInCheck(board, p)) out.push(p);
  }
  return out;
}

/**
 * Todas as jogadas legais de `player`. Pré-condição:
 * `player === board.currentPlayer` (legalidade é definida para o jogador da
 * vez; a UI/servidor só consultam o jogador atual).
 */
export function allLegalMoves(board: Board, player: number): Move[] {
  const out: Move[] = [];
  for (const [pos] of board.iterPieces(player)) {
    for (const m of board.legalMoves(pos)) out.push(m);
  }
  return out;
}

/** Verifica se a vez pode prosseguir sem gerar lances de todas as peças. */
export function hasLegalMove(board: Board, player: number): boolean {
  for (const [pos] of board.iterPieces(player)) {
    if (board.hasLegalMoveFrom(pos)) return true;
  }
  return false;
}

// ---------- Pontuação ----------

export type ScoreEvent =
  | { type: "capture"; kind: ScoringPieceKind }
  | { type: "check" }
  | { type: "multiCheck" }
  | { type: "checkmate" };

/** Pontos BASE de um evento (antes do multiplicador de sem-rei). */
export function scoreEventBase(
  s: ScoringSettings,
  ev: ScoreEvent
): number {
  switch (ev.type) {
    case "capture":
      return s.capture[ev.kind] ?? 0;
    case "check":
      return s.check;
    case "multiCheck":
      return s.multiCheck;
    case "checkmate":
      return s.checkmate;
  }
}
