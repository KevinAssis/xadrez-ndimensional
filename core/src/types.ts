import { VARIANT_KINDS, type VariantPieceKind } from "./piece-catalog";
export { VARIANT_KINDS, VARIANT_PIECES, VARIANT_ALIASES, PIECE_FAMILIES, type VariantPieceKind, type PieceFamily, type Movement } from "./piece-catalog";

/**
 * Tipos do núcleo do jogo.
 *
 * O tabuleiro é N-dimensional (2, 3 ou 4 dimensões) e multi-jogador:
 * cada jogo tem de 2 a 24 jogadores.
 *
 * Uma posição é um vetor com um índice por dimensão (índice = dimensão).
 * "Dimensão" = eixo (ex.: x, y, z, w); "sentido" = +1 ou -1 ao longo dele.
 *
 * Cada peça pertence a um jogador (índice 0..numPlayers-1). A cor visual
 * da peça é derivada do índice pelo tema da UI (paleta de 24 cores).
 */

export type PieceKind =
  | "king"
  | "bishop"
  | "rook"
  | "knight"
  | "pawn"
  | "unicorn"
  | "balloon"
  | "queen"
  | "amazon"
  | VariantPieceKind
  | "duck"
  /**
   * Parede: peça imóvel que não pertence a nenhum jogador (player =
   * {@link NO_PLAYER}). Bloqueia qualquer caminho (deslizantes param nela),
   * não se move, não ataca e não pode ser capturada.
   */
  | "wall";

export const PIECE_KINDS: readonly PieceKind[] = [
  "king", "bishop", "rook", "knight", "pawn", "unicorn", "balloon",
  "queen", "amazon", "wall", ...VARIANT_KINDS, "duck",
];

/** Índice do "dono" de uma peça sem jogador (parede ou pato). */
export const NO_PLAYER = -1;

/** A peça é uma parede (imóvel, sem dono)? */
export function isWall(p: Piece | null | undefined): p is Piece & { kind: "wall" } {
  return !!p && p.kind === "wall";
}

/** Um valor por dimensão (ex.: [1, 4] no 2D, [2, 0, 3] no 3D). */
export type Position = readonly number[];

export interface Piece {
  kind: PieceKind;
  /**
   * Índice do jogador dono da peça (0..numPlayers-1). É também o índice
   * na paleta de cores dos jogadores. Parede: {@link NO_PLAYER} (-1).
   */
  player: number;
  /**
   * ID estável da peça (persistido no snapshot). Necessário para rastrear
   * torres já movimentadas (roque). Opcional — `Board.place` atribui um
   * novo ID quando ausente.
   */
  id?: number;
}

/**
 * Metadados de peão: se o movimento duplo inicial ainda está disponível.
 * (A promoção é agora definida pelo plano de promoção, e não por distância.)
 */
export interface PawnMeta {
  firstMoveUsed: boolean;
}

/**
 * Plano de promoção de um peão: eixo e valor.
 *
 * Z=1 define uma linha em 2D, um plano em 3D e um hiperplano em 4D.
 * Um peão promove quando chega a qualquer casa em que `pos[axis] === value`.
 */
export interface PromotionPlane {
  axis: number;
  value: number;
}

export interface BoardConfig {
  /** Quantidade de dimensões: 2, 3 ou 4. */
  dimensions: number;
  /** Modo Pato, com um obstáculo neutro compartilhado entre os jogadores. */
  duckChess?: boolean;
  /** Tamanho de cada dimensão (ex.: [8, 8] no 2D). */
  sizes: readonly number[];
  /** Número de jogadores: 2..24. */
  numPlayers: number;
  /**
   * Plano de promoção por jogador (índice 0..numPlayers-1). `null` significa
   * "ainda não definido" — o criador deve definir antes de iniciar.
   */
  promotions: readonly (PromotionPlane | null)[];
  /**
   * Opções de promoção por jogador: quais peças o peão pode se tornar ao
   * chegar ao plano. Omissível = padrão ({@link DEFAULT_PROMOTION_OPTIONS} =
   * todas as promovíveis, menos amazona). Rei/peão/parede nunca são opção.
   */
  promotionOptions?: readonly (readonly PieceKind[])[];
  /**
   * Ordem de turno: permutação de 0..numPlayers-1. O jogo avança em `turnOrder`.
   */
  turnOrder: readonly number[];
  /** Índice do time de cada vaga. Ausente = cada um por si. */
  teams?: readonly number[];
}

export interface Move {
  from: Position;
  to: Position;
  captures: boolean;
  duck?: { from: Position | null; to: Position };
  /** Se o peão chegar a promover e o jogador escolher outra peça. */
  promotionKind?: PieceKind;
  /**
   * Presente quando a jogada é um roque: o rei se move (from→to) e a torre
   * também se move (rookFrom→rookTo). A torre NÃO é capturada nem é o
   * "movido" da jogada — o rei é.
   */
  castling?: { rookFrom: Position; rookTo: Position };
  /**
   * Presente quando a jogada é captura en passant: a peça capturada está em
   * `capturedAt` (a casa do peão capturado — NÃO a casa de destino, que é
   * a casa que o peão passou por cima).
   */
  enPassant?: { capturedAt: Position };
}

/** Estado de captura en passant disponível (a jogada anterior foi um duplo passo de peão). */
export interface EnPassantState {
  /** Posição do peão duplo-avançado (já pós-movimento). */
  pawnPos: Position;
  /** Dono do peão. */
  player: number;
  /** Eixo ao longo do qual o peão avançou (o da promoção dele). */
  axis: number;
  /** Direção do duplo passo (+1 ou -1 ao longo do eixo de promoção). */
  toward: 1 | -1;
}

/** Resultado de uma jogada aplicada (o servidor usa para registrar o histórico). */
export interface MoveResult {
  duck?: { from: Position | null; to: Position };
  /** Peça capturada (null = sem captura). */
  captured: { kind: PieceKind; player: number } | null;
  /** Presente quando a jogada é roque. */
  castling?: { rookFrom: Position; rookTo: Position };
  /** Presente quando a jogada é captura en passant. */
  enPassant?: { capturedAt: Position };
}

export interface BoardSnapshot {
  duckChess?: boolean;
  jokerPatterns?: (PieceKind | null)[];
  d: number;
  sizes: number[];
  cells: Record<string, { kind: PieceKind; player: number; id?: number }>;
  pawnMeta: Record<string, PawnMeta>;
  /** ID estável da próxima peça atribuída (persistido p/ sobreviver restart). */
  nextPieceId?: number;
  /** En passant disponível após a última jogada (jogada anterior = duplo passo de peão). */
  enPassant?: { pawnPos: number[]; player: number; axis: number; toward: 1 | -1 } | null;
  /** Jogadores cujo rei já se moveu (roque perdido para eles). */
  kingMoved?: number[];
  /** IDs de torres que já se moveram (roque perdido para essas torres). */
  movedRooks?: number[];
  /** Índice do jogador que joga agora (sempre em `turnOrder`). */
  currentPlayer: number;
  numPlayers: number;
  promotions: (PromotionPlane | null)[];
  /** Opções de promoção por jogador (ver BoardConfig.promotionOptions). */
  promotionOptions: PieceKind[][];
  turnOrder: number[];
  teams?: readonly number[];
  /** Jogadores com peças inertes (não se movem/atacam; bloqueiam e são capturáveis). */
  inertPlayers: number[];
}

// ---------- Tempo / relógio ----------

/** Janela diária sem contagem, em minutos desde a meia-noite de Brasília (UTC−3). */
export interface DailyClockPause {
  startMinute: number;
  endMinute: number;
}

/**
 * Controles de tempo (o criador escolhe na criação / em pre):
 * - `none`: sem relógio (comportamento antigo).
 * - `hourglass` (ampulheta): `baseMs` é o tempo TOTAL de cada jogador para a
 *   partida; o tempo gasto pelo jogador da vez é transferido aos demais
 *   ativos (dividido igualmente), então a soma de todos é constante.
 * - `perMove` (por jogada): `baseMs` é o orçamento POR JOGADA; o increment
 *   acumula — a n-ésima jogada sai com `base + (n-1)×incrementMs`.
 * - `total` (tempo total da partida, clássico "10+5"): `baseMs` é o tempo
 *   TOTAL de cada jogador; `delayMs` = tempo grátis no início de cada turno
 *   (o relógio só conta depois); `incrementMs` = tempo adicionado ao
 *   concluir cada jogada.
 * - Delay/incremento só existem em `perMove` e `total`.
 */
export type TimeControl =
  | { kind: "none" }
  | ({ dailyPause?: DailyClockPause } & (
      | { kind: "hourglass"; baseMs: number }
      | { kind: "perMove"; baseMs: number; delayMs: number; incrementMs: number }
      | { kind: "total"; baseMs: number; delayMs: number; incrementMs: number }
    ));

/**
 * Estado de tempo por jogo. `remainingMs` está consolidado no instante
 * `updatedAt` (epoch ms): o valor "vivo" de cada relógio em `now` é derivado
 * com {@link displayMs} (tempo = f(estado, now); só o relógio do jogador da
 * vez anda).
 */
export interface TimeState {
  control: TimeControl;
  /** Instante (epoch ms) em que `remainingMs` foi consolidado. */
  updatedAt: number;
  /** Tempo restante consolidado por jogador (índice = player). */
  remainingMs: number[];
  /** Jogadas concluídas por jogador (acúmulo do incremento em `perMove`). */
  movesMade: number[];
  /** Jogadores que esgotaram o tempo (fora do jogo). */
  flagged: boolean[];
  /** Vagas assumidas por bots reserva têm relógio parado em zero. */
  reservePaused?: boolean[];
}

// ───────────────────────────────────────────────────────────────────────
// Histórico / resultado / log de pontos (compartilhado entre servidor e UI)
// ───────────────────────────────────────────────────────────────────────

/** Resultado do jogo (preenchido ao finalizar).
 * `resign`: quem desistiu foi `by` (null se quem desistiu é o criador sem
 * slot); o vencedor é o próximo jogador da vez (em 2p, o oponente).
 * `draw`: empate por proposta aceita.
 * `timeout`: `by` esgotou o tempo; com 2p o oponente vence; com N>2 o jogo
 * continua sem o flagado até restar 1 ativo, que vence.
 * `checkmate`: `mated` foi eliminado (rei capturado/xeque parado); `winner`
 * = o último jogador com rei vivo (2p = o oponente do mateado).
 * `score`: fim por pontuação; `winner` = maior pontuação entre jogadores
 * no jogo (`null` = empate técnico entre os melhores). */
/** Em times, winner identifica uma vaga representante da equipe vencedora. */
export type GameResult =
  | { type: "resign"; by: number | null; winner: number; at: string }
  | { type: "draw"; reason?: "material"; at: string }
  | { type: "timeout"; by: number; winner: number; at: string }
  | { type: "checkmate"; winner: number; mated: number | null; at: string }
  | { type: "duck"; winner: number; reason: "capture" | "stalemate"; at: string }
  | { type: "score"; winner: number | null; at: string };

/** Peça que saiu do tabuleiro na resolução do turno. */
export interface HistoryRemoval {
  position: number[];
  kind: PieceKind;
  player: number;
}

/** Entrada de histórico: uma jogada feita durante o jogo. */
export interface HistoryMoveEntry {
  type: "move";
  /** Número sequencial da jogada (1 = primeira). */
  n: number;
  from: number[];
  to: number[];
  /** Jogador que moveu (índice). */
  player: number;
  /** Tipo da peça após a jogada (pós-promoção, se houve). */
  piece: PieceKind;
  /** Tipo da peça capturada (null = sem captura). */
  captured: PieceKind | null;
  /** Dono da peça capturada. Ausente em registros antigos. */
  capturedPlayer?: number;
  /** Peças retiradas na resolução desta jogada. */
  removedPieces?: HistoryRemoval[];
  /** Tipo para o qual o peão promoveu (null = sem promoção). */
  promoted: PieceKind | null;
  /** Jogadores que passaram a estar em xeque com esta jogada. */
  checks: number[];
  /** Vítima do xeque-mate causado por esta jogada (null = não houve). */
  checkmate: number | null;
  /** Pontos que o jogador ganhou nesta jogada (modo pontuação). */
  points: number;
  /** Roque dessa jogada (a torre também se moveu). */
  castling?: { rookFrom: number[]; rookTo: number[] };
  /** En passant dessa jogada: casa do peão capturado (NÃO é a casa de destino). */
  capturedAt?: number[];
  duck?: { from: number[] | null; to: number[] };
  /** ISO timestamp. */
  at: string;
}

/** Entrada de histórico: evento de fim de jogo (espelha 1:1 o `GameResult`). */
export type HistoryEndEntry = GameResult;

/** Linha do histórico do jogo, em ordem cronológica. */
export type HistoryEntry = HistoryMoveEntry | HistoryEndEntry |
  { type: "reserve"; player: number; n: number; at: string; reason?: "vacancy" | "absence" } |
  { type: "flag"; by: number; removedPieces: HistoryRemoval[]; at: string };

/** Entrada do log de pontos. */
export interface ScoreLogEntry {
  player: number;
  delta: number;
  reason: string;
  at: string;
}
