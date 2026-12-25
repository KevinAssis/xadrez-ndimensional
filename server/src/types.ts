import type { ReserveBotConfig } from "../../core/src/bots";
import { type Board } from "../../core/src/board";
import {
  type BoardSnapshot,
  type PieceKind,
  type PromotionPlane,
  type TimeState,
} from "../../core/src/types";
import {
  type GameResult,
  type HistoryMoveEntry,
  type HistoryEntry,
  type ScoreLogEntry,
} from "../../core/src/types";
import { type GameRules } from "../../core/src/rules";
import type { Random2DPreset } from "../../core/src/presets";

export type GameStatus = "pre" | "active" | "finished";

export function isPlayerOutlineColor(value: unknown): value is string {
  return typeof value === "string" && (value === "fill" || /^#[0-9a-f]{6}$/i.test(value));
}

// Tipos compartilhados com o motor de regras (core). Re-exportados para
// manter a API existente de importação (`./types`).
export type {
  GameResult,
  HistoryMoveEntry,
  HistoryEntry,
  ScoreLogEntry,
};

/** Linha do histórico do jogo (jogadas + evento final). */
export type { HistoryEndEntry } from "../../core/src/types";

/** Limite de mensagens guardadas por jogo (as mais antigas saem). */
export const CHAT_MAX_MESSAGES = 200;

/**
 * Convite de jogo (só em `pre`): um usuário cadastrado foi convidado para o
 * jogo e comprometerá o slot indicado ao aceitar. Persiste no server até ser
 * aceito ou o jogo ficar com todos os slots preenchidos.
 */
export interface Invitation {
  id: string;
  /** Usuário convidado (id da conta). */
  userId: string;
  /** Slot vazio que o convidado ocupará ao aceitar. */
  slot: number;
  /** ISO timestamp do convite. */
  invitedAt: string;
  /** Nome preservado quando duas contas com vagas no jogo são mescladas. */
  guestName?: string;
}

/** Mensagem de chat (jogadores E expectadores falam; persistida por jogo). */
export interface ChatMessage {
  id: string;
  userId: string;
  /** Nome de exibição do autor (denormalizado; sobrevive a renomeio). */
  name: string;
  text: string;
  /** ISO timestamp. */
  at: string;
}

/** Proposta de empate pendente. `by` = slot do proponente; `accepts` = slots
 * que já aceitaram (aceite de um usuário cobre todos os slots que ele tem). */
export interface DrawProposal {
  by: number;
  byUserId: string;
  accepts: number[];
  at: string;
}

export interface UserRecord {
  id: string;
  admin?: boolean;
  sessionToken?: string;
  name: string;
  passwordHash: string;
  salt: string;
  createdAt: string;
  /**
   * Senha já trocada do padrão. Para o admin (criado com a senha padrão
   * "admin"), `false` até a primeira troca — o login/boot então sugere
   * trocar. Demais usuários: `true` desde a criação.
   */
  passwordChanged: boolean;
}

export interface GameRetention {
  unstartedHours: number | null;
  finishedHours: number | null;
}

export function isRetentionHours(value: unknown): value is number | null {
  return value === null ||
    (typeof value === "number" && Number.isInteger(value) && value >= 1 && value <= 87600);
}

export interface TransferOffer {
  id: string;
  fromId: string;
  toId: string;
  includeTemplates: boolean;
}

export interface PublicUser {
  id: string;
  name: string;
  createdAt: string;
  /** True quando o admin ainda usa a senha padrão (sugestão de troca). */
  suggestPasswordChange: boolean;
}

export type ChampionshipScoring = "gamePoints" | "result";

export interface Championship {
  id: string;
  name: string;
  creatorId: string;
  scoring: ChampionshipScoring;
  reserveBot?: ReserveBotConfig | null;
  /** Ausente usa a regra automática de cada relógio. Null desativa. */
  noShowMinutes?: number | null;
  cancelledAt?: string;
  fixtureBatches?: ChampionshipBatch[];
}

export type FixtureSource = string | { winnerOf: string };

export interface ChampionshipFixture {
  sources: FixtureSource[];
  round?: number;
  permutationRevision?: string;
  replayOf?: string;
  replayDelayMs?: number;
  initialBoard?: BoardSnapshot;
  onAvailability?: true;
}

export interface FixtureSetup {
  board: BoardSnapshot;
  control: TimeState["control"];
  rules: GameRules;
  playerColors: (string | null)[];
  playerOutlineColors: (string | null)[];
}

export interface QueuedFixture {
  id: string;
  name: string;
  sources: FixtureSource[];
  round?: number;
}

export interface ChampionshipBatch {
  setup: FixtureSetup;
  earliest: string;
  permutationRevision?: string;
  pending: QueuedFixture[];
}

interface ChampionshipSchedule {
  championshipId?: string;
  scheduledAt?: string;
  championshipModel?: boolean;
  cancelledAt?: string;
  cancelReason?: "absence";
  fixture?: ChampionshipFixture;
}

export interface GamePlayer {
  enteredAt?: string;
  reserveTakenOver?: boolean;
  reserveCalled?: boolean;
  mergedAccount?: boolean;
  botStyle?: import("../../core/src/bots").BotStyle;
  botLevel?: import("../../core/src/bots").BotLevel;
  botThinkMs?: number;
  botNodeLimit?: import("../../core/src/bots").StrategistNodeLimit;
  id: number;
  userId: string | null;
  /** Convidado sem conta (joga no mesmo aparelho); null = sem convidado. */
  guestName: string | null;
}

/** Jogo em memória (com `Board` ao vivo). */
export interface GameRecord extends ChampionshipSchedule {
  reserveBot?: ReserveBotConfig | null;
  id: string;
  name: string;
  status: GameStatus;
  board: Board;
  /** Estado do relógio (`{kind:"none"}` = sem tempo). */
  time: TimeState;
  creatorId: string;
  /** Jogadores em slots (índice = identidade do jogador, fixo). */
  players: GamePlayer[];
  createdAt: string;
  startedAt: string | null;
  finishedAt: string | null;
  /** Cores por jogo (índice = jogador). null = usar cor global/aleatória. */
  playerColors: (string | null)[];
  /** null = preto, "fill" = cor da peça, #rrggbb = cor escolhida. */
  playerOutlineColors: (string | null)[];
  /** Resultado final (null até o jogo terminar). */
  result: GameResult | null;
  /** Proposta de empate pendente (null = nenhuma). */
  drawProposal: DrawProposal | null;
  /** Regras de vitória/xeque (2p é sempre lastKing/eliminate clássico). */
  rules: GameRules;
  /** Pontos por jogador (modo `score`; zeros em `lastKing`). */
  scores: number[];
  /** Jogadores eliminados (saiu do jogo), na ordem da eliminação. */
  eliminated: number[];
  /** Log curto de pontos ganhos (cap 50, mais antigo cortado). */
  scoreLog: ScoreLogEntry[];
  /** Último jogador que se moveu (contexto p/ pontos de mate; null = ainda). */
  lastMover: number | null;
  /**
   * Histórico persistente do jogo: uma entrada por jogada + uma entrada
   * final de resultado quando o jogo termina (null até lá).
   */
  history: HistoryEntry[];
  /** Chat do jogo (jogadores + expectadores; cap `CHAT_MAX_MESSAGES`). */
  chat: ChatMessage[];
  /** Expectadores banidos do chat (ids de usuário). */
  chatBans: string[];
  /** Convites pendentes (só fazem sentido em `pre`). */
  invitations: Invitation[];
  /** Última alteração (usado para ordenar a lista). */
  lastUpdatedAt: string;
}

/** Jogo serializado (persistido em disco; `board` vira snapshot). */
export interface SerializedGameRecord extends ChampionshipSchedule {
  reserveBot?: ReserveBotConfig | null;
  id: string;
  name: string;
  status: GameStatus;
  board: BoardSnapshot;
  time: TimeState;
  creatorId: string;
  players: (GamePlayer & { reserveBotLevel?: import("../../core/src/bots").BotLevel })[];
  createdAt: string;
  startedAt: string | null;
  finishedAt: string | null;
  playerColors: (string | null)[];
  playerOutlineColors?: (string | null)[];
  result: GameResult | null;
  drawProposal: DrawProposal | null;
  rules: GameRules;
  scores: number[];
  eliminated: number[];
  scoreLog: ScoreLogEntry[];
  lastMover: number | null;
  history: HistoryEntry[];
  chat: ChatMessage[];
  chatBans: string[];
  invitations: Invitation[];
  lastUpdatedAt: string;
}

/** Peça de um template: posição (2 a 4 coords), tipo e dono. */
export interface TemplatePiece {
  position: number[];
  kind: PieceKind;
  player: number;
}

/**
 * Template de tabuleiro global (backend). Campos `d`/`sizes`/`numPlayers`
 * são opcionais (`null` = não definido); `pieces` pode ser vazio.
 * `promotions`/`playerColors` (índice = jogador) também são opcionais.
 */
export interface TemplateRecord {
  id: string;
  name: string;
  d: number | null;
  sizes: number[] | null;
  numPlayers: number | null;
  pieces: TemplatePiece[];
  preset?: Random2DPreset;
  /** Planos de promoção por jogador; `null` = não armazenado no template. */
  promotions: (PromotionPlane | null)[] | null;
  /** Cores por jogo por jogador; `null` = não armazenado no template. */
  playerColors: (string | null)[] | null;
  teams?: number[];
  creatorId: string;
  formerCreatorName?: string;
  createdAt: string;
}
