/**
 * Simulação de jogadas — puro no navegador, por jogo e por navegador.
 *
 * Clona o estado do jogo real (Board + metadados) num estado local e joga
 * por cima dele, usando exatamente os mesmos componentes do motor de regras
 * do servidor (core/engine). A UI lê o estado simulado em vez do jogo real,
 * sem nunca chamar a API: nada persiste, nenhum outro jogador/espectador é
 * afetado.
 *
 * Regras de simulação (deliberadamente simples):
 * - Só é permitido em jogos ATIVOS (em `pre`/`finished` não há "próximas
 *   jogadas").
 * - Qualquer peça (qualquer jogador) selecionada — sem restrição de turno.
 * - Sem relógio (`time.flagged` sempre false) e sem proposta de empate.
 * - O resultado simulado (se houver) é local; o jogo real não muda.
 */
import {
  Board,
  applyMoveOutcome,
  nextPlayer,
  playersInCheck,
  type BoardSnapshot,
  type GameRules,
  type GameResult,
  type HistoryEntry,
  type PieceKind,
  type Position,
  type ScoreLogEntry,
} from "@core";

export interface SimulationState {
  /** Id do jogo real (contexto). */
  gameId: string;
  // Snapshot clínico: peça em cada casa, pawnMeta, estado interno de
  // turno/en passant etc. — clones independentes do jogo real.
  board: Board;
  rules: GameRules;
  scores: number[];
  eliminated: number[];
  scoreLog: ScoreLogEntry[];
  history: HistoryEntry[];
  result: GameResult | null;
  lastMover: number | null;
  time: { flagged: boolean[] };
  drawProposal: null;
}

/** Cria o estado de simulação a partir do jogo real. Clones profundos. */
export interface CreateSimulationOptions {
  snapshot: BoardSnapshot;
  rules: GameRules;
  scores: number[];
  eliminated: number[];
  scoreLog: ScoreLogEntry[];
  history: HistoryEntry[];
  lastMover: number | null;
  gameId: string;
}

export function createSimulation(opts: CreateSimulationOptions): SimulationState {
  const { snapshot, rules, scores, eliminated, scoreLog, history, lastMover, gameId } = opts;
  const board = Board.fromSnapshot(structuredClone(snapshot));
  return {
    gameId,
    board,
    rules: structuredClone(rules),
    scores: [...scores],
    eliminated: [...eliminated],
    scoreLog: structuredClone(scoreLog),
    history: structuredClone(history),
    result: null,
    lastMover,
    time: { flagged: Array.from({ length: board.numPlayers }, () => false) },
    drawProposal: null,
  };
}

export interface SimMoveOutcome {
  ok: boolean;
  error?: string;
}

/**
 * Aplica uma jogada no estado simulado. Retorna `{ok: false, error}` para
 * jogada ilegal / imóvel / já terminada.
 *
 * A execução é idêntica ao fluxo do servidor (`POST /move`): seta o jogador
 * da peça como atual, captura o estado de xeque antes, move, avança o turno
 * (pulando flagados/eliminados) e aplica o resultado (pontuação, xeques,
 * resolução, fim de jogo).
 */
export function simulateMove(
  sim: SimulationState,
  from: Position,
  to: Position,
  promotionKind?: PieceKind,
  duckTo?: Position
): SimMoveOutcome {
  if (sim.result) {
    return { ok: false, error: "O jogo simulado já terminou." };
  }
  const board = sim.board;
  const piece = board.get(from);
  if (!piece) return { ok: false, error: "Casa de partida vazia." };
  if (piece.kind === "wall") {
    return { ok: false, error: "Parede: imóvel, não pertence a nenhum jogador." };
  }
  if (piece.player < 0) {
    return { ok: false, error: "Parede: imóvel." };
  }
  if (board.inertPlayers.has(piece.player)) {
    return { ok: false, error: "Peças inertes não se movem." };
  }
  const mover = piece.player;
  const prevPlayer = board.currentPlayer;
  board.setCurrentPlayer(mover);
  const checkBefore = new Set(playersInCheck(board));
  let moveResult;
  try {
    moveResult = board.move(from, to, promotionKind, duckTo);
  } catch (err) {
    board.setCurrentPlayer(prevPlayer);
    return {
      ok: false,
      error: err instanceof Error ? err.message : "Jogada ilegal.",
    };
  }
  board.setCurrentPlayer(nextPlayer(sim, mover));
  const moved = board.get(to);
  const promoted =
    piece.kind === "pawn" && moved !== null && moved.kind !== "pawn"
      ? moved.kind
      : null;
  applyMoveOutcome(sim, mover, moveResult.captured, checkBefore, {
    from: [...from],
    to: [...to],
    piece: moved?.kind ?? "pawn",
    promoted,
    castling: moveResult.castling
      ? { rookFrom: [...moveResult.castling.rookFrom], rookTo: [...moveResult.castling.rookTo] }
      : undefined,
    duck: moveResult.duck,
    capturedAt: moveResult.enPassant?.capturedAt
      ? [...moveResult.enPassant.capturedAt]
      : undefined,
  });
  return { ok: true };
}

/**
 * Retorna as casas legais de destino da peça na casa `from`, como o
 * servidor faria para o jogador da peça. Em simulação, o turno atual é
 * trocado localmente (e restaurado).
 */
export function simLegalMoves(
  sim: SimulationState,
  from: Position
): Set<string> {
  const board = sim.board;
  const piece = board.get(from);
  if (!piece || piece.kind === "wall" || piece.player < 0) return new Set();
  if (board.inertPlayers.has(piece.player)) return new Set();
  const prev = board.currentPlayer;
  board.setCurrentPlayer(piece.player);
  try {
    const set = new Set<string>();
    for (const m of board.legalMoves(from)) set.add(m.to.join("_"));
    return set;
  } finally {
    board.setCurrentPlayer(prev);
  }
}
