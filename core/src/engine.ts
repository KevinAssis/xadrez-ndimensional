/**
 * Motor de regras do jogo (compartilhado entre servidor e UI).
 *
 * Opera sobre `EngineGame` (estado mínimo: board, regras, pontuação,
 * eliminações, histórico, resultado) e implementa exatamente o mesmo fluxo
 * de fim/pontuação que o servidor — a simulação por navegador usa a MESMA
 * lógica, garantindo que nada diverge.
 *
 * O servidor passa um `GameRecord` (que satisfaz `EngineGame` estruturalmente);
 * a UI de simulação passa um estado local criado a partir do snapshot do jogo.
 */
import {
  hasLegalMove,
  isInCheck,
  isSquareAttacked,
  playersInCheck,
  scoreEventBase,
  type GameRules,
  type ScoreEvent,
  type ScoringPieceKind,
  type StaleCheckRule,
} from "./rules";
import { type Board } from "./board";
import { insufficientMaterial } from "./mating-material";
import {
  VARIANT_PIECES,
  type VariantPieceKind,
  type GameResult,
  type HistoryEntry,
  type ScoreLogEntry,
  type PieceKind,
  type Position,
  type HistoryRemoval,
} from "./types";

/**
 * Visão mínima do jogo que o motor dependia. O `GameRecord` do servidor
 * satisfaz esta interface; a simulação por navegador a satisfaz com um
 * estado local (sem `status` — não há "fim de jogo" persistido).
 */
export interface EngineGame {
  board: Board;
  rules: GameRules;
  scores: number[];
  eliminated: number[];
  scoreLog: ScoreLogEntry[];
  lastMover: number | null;
  history: HistoryEntry[];
  result: GameResult | null;
  /** Flag de tempo por jogador (simulação: sempre false). */
  time: { flagged: boolean[] };
  /** Proposta de empate pendente (simulação: null). */
  drawProposal: unknown;
  /** Status do jogo (servidor); ausente na simulação de UI. */
  status?: "pre" | "active" | "finished";
  finishedAt?: string | null;
}

const PIECE_NAMES: Record<string, string> = {
  pawn: "peão",
  knight: "cavalo",
  bishop: "bispo",
  rook: "torre",
  unicorn: "unicórnio",
  balloon: "balão",
  amazon: "amazona",
  queen: "rainha",
  king: "rei",
};

/** Jogador ainda "no jogo" (não eliminado). */
export function inGame(g: EngineGame, p: number): boolean {
  return !g.eliminated.includes(p);
}

/**
 * Jogadores com peças inertes: flagados (tempo) ou eliminados, quando
 * `pieceFate === "inert"`.
 */
export function computeInertPlayers(g: EngineGame): number[] {
  if (g.rules.pieceFate !== "inert") return [];
  const out: number[] = [];
  for (let p = 0; p < g.board.numPlayers; p++) {
    if (g.time.flagged[p] || g.eliminated.includes(p)) out.push(p);
  }
  return out;
}

/** Aplica o conjunto de inertes calculado no tabuleiro. */
export function syncInert(g: EngineGame): void {
  g.board.setInertPlayers(computeInertPlayers(g));
}

/** Soma pontos (com arredondamento a 2 casas) e registra no log (cap 50). */
export function addScore(
  g: EngineGame,
  player: number,
  delta: number,
  reason: string
): void {
  const pts = Math.round(delta * 100) / 100;
  g.scores[player] = Math.round((g.scores[player] + pts) * 100) / 100;
  g.scoreLog.unshift({
    player,
    delta: pts,
    reason,
    at: new Date().toISOString(),
  });
  if (g.scoreLog.length > 50) g.scoreLog.length = 50;
}

function eventReason(ev: ScoreEvent): string {
  switch (ev.type) {
    case "capture":
      return `captura ${PIECE_NAMES[ev.kind] ?? VARIANT_PIECES[ev.kind as VariantPieceKind]?.label.toLowerCase() ?? ev.kind}`;
    case "check":
      return "xeque";
    case "multiCheck":
      return "xeque múltiplo";
    case "checkmate":
      return "xeque-mate";
  }
}

/**
 * Aplica um evento de pontuação: pontos base × (debuff de sem-rei, se o
 * jogador que ganha está sem rei). `kinglessMultiplier = 1` → sem efeito.
 */
export function applyScoreEvent(
  g: EngineGame,
  player: number,
  ev: ScoreEvent
): void {
  const base = scoreEventBase(g.rules.scoring, ev);
  if (base === 0) return;
  let pts = base;
  if (!g.board.hasKing(player)) {
    pts = base * g.rules.scoring.kinglessMultiplier;
  }
  if (pts === 0) return;
  addScore(g, player, pts, eventReason(ev));
}

function takeForResolution(board: Board, position: Position, removed?: HistoryRemoval[]): void {
  const piece = board.take(position);
  if (piece && removed) removed.push({ position: [...position], kind: piece.kind, player: piece.player });
}

/**
 * Destino do jogador sem rei em modo score (`kingless === "continue"`):
 * o rei sai do tabuleiro (como se capturado) e os pontos de mate vão para o
 * causador, mas o jogador **continua no jogo** — mantém as peças e move
 * normalmente (com o multiplicador de penalidade).
 */
export function kinglessContinue(
  g: EngineGame,
  victim: number,
  cause: number | null,
  removed?: HistoryRemoval[],
): void {
  const kp = g.board.kingPos(victim);
  if (kp) takeForResolution(g.board, kp, removed);
  if (cause !== null && g.rules.victory === "score") {
    applyScoreEvent(g, cause, { type: "checkmate" });
  }
}

export function eliminatePlayer(
  g: EngineGame,
  victim: number,
  cause: number | null,
  removed?: HistoryRemoval[],
): void {
  if (!inGame(g, victim)) return;
  g.eliminated.push(victim);
  g.drawProposal = null;
  const kp = g.board.kingPos(victim);
  if (kp) {
    takeForResolution(g.board, kp, removed);
    if (cause !== null) {
      applyScoreEvent(g, cause, { type: "checkmate" });
    }
  }
  if (g.rules.pieceFate === "remove") {
    for (const [pos] of [...g.board.iterPieces(victim)]) {
      takeForResolution(g.board, pos, removed);
    }
  }
  syncInert(g);
}

/** Finaliza o jogo (status/timestamp, quando o estado carrega status). */
export function finishGame(g: EngineGame): void {
  if (g.status === "finished") return;
  const at = new Date().toISOString();
  if (g.status !== undefined) {
    g.status = "finished";
    g.finishedAt = at;
  }
  g.drawProposal = null;
}

/** Registra o resultado final (uma vez por jogo) e finaliza. */
export function recordResult(g: EngineGame, result: GameResult): void {
  if (g.result) return;
  g.result = result;
  finishGame(g);
}

/** Espelha o resultado como entrada final de histórico. */
export function resultToHistory(r: GameResult): HistoryEntry {
  return r;
}

/**
 * Push da entrada final de histórico (a linha do resultado), no máximo
 * uma por jogo. Chamado ao final de cada fluxo que pode terminar o jogo
 * (jogada, flag, desistência, aceite de empate, start), DEPOIS da entrada
 * de jogada, para manter a ordem cronológica.
 */
export function pushEndHistory(g: EngineGame): void {
  if (!g.result) return;
  const r = g.result;
  if (g.history.some((h) => h.type !== "move" && h.type === r.type)) return;
  g.history.push(resultToHistory(r));
}

/** Próximo jogador na turnOrder, pulando flagados E eliminados. */
export function nextPlayer(g: EngineGame, from: number): number {
  const order = g.board.turnOrder;
  const i = order.indexOf(from);
  for (let step = 1; step <= order.length; step++) {
    const nxt = order[(i + step) % order.length];
    if (!g.time.flagged[nxt] && inGame(g, nxt)) return nxt;
  }
  return from; // inalcançável (o jogo termina antes)
}

/**
 * Resolve a vez do jogador atual:
 * - em xeque sem lances (xeque parado): 2p = xeque-mate clássico; 3+ segue
 *   `rules.staleCheck` (eliminate/capture → elimina; pass → passa a vez).
 * - sem xeque sem lances: 2p = stalemate (empate); 3+ = pass.
 * Termina assim que o jogador da vez puder agir (ou o jogo acaba).
 * Loop limitado + detecção de ciclo (sem lances no meio → jogo estagnado).
 */
export function resolveGame(g: EngineGame, removed?: HistoryRemoval[]): GameResult | null {
  const passed = new Set<number>();
  for (let i = 0; i < g.board.numPlayers + 2 && !g.result; i++) {
    const cur = g.board.currentPlayer;
    if (!inGame(g, cur) || (g.board.duckChess && g.time.flagged[cur])) {
      g.board.setCurrentPlayer(nextPlayer(g, cur));
      continue;
    }
    if (hasLegalMove(g.board, cur)) break;
    if (g.board.duckChess) {
      recordResult(g, { type: "duck", winner: cur, reason: "stalemate", at: new Date().toISOString() });
      break;
    }
    if (isInCheck(g.board, cur)) {
      if (g.board.numPlayers === 2) {
        const opp = g.board.turnOrder.find((p) => p !== cur) ?? cur;
        recordResult(g, {
          type: "checkmate",
          winner: opp,
          mated: cur,
          at: new Date().toISOString(),
        });
        break;
      }
      const rule: StaleCheckRule = g.rules.staleCheck;
      if (rule === "pass") {
        if (passed.has(cur)) break; // ciclo completo sem lances: estagnado
        passed.add(cur);
        g.board.setCurrentPlayer(nextPlayer(g, cur));
      } else {
        // eliminate/capture: rei removido como se capturado. Em score, a
        // regra `kingless` decide o destino do jogador sem rei.
        // Um aliado pode ter jogado entre o xeque e a vez da vítima.
        let cause = g.lastMover;
        if (g.board.teams) {
          const king = g.board.kingPos(cur)!;
          const checks = (p: number) => !g.board.allied(p, cur) && isSquareAttacked(g.board, king, p);
          if (cause === null || !checks(cause)) cause = g.board.turnOrder.find(checks) ?? null;
        }
        if (g.rules.victory === "score" && g.rules.kingless === "continue") {
          kinglessContinue(g, cur, cause, removed);
        } else {
          eliminatePlayer(g, cur, cause, removed);
        }
        if (g.board.teams && checkEnd(g)) break;
        g.board.setCurrentPlayer(nextPlayer(g, cur));
      }
    } else {
      if (g.board.numPlayers === 2) {
        recordResult(g, { type: "draw", at: new Date().toISOString() });
        break;
      }
      if (passed.has(cur)) break;
      passed.add(cur);
      g.board.setCurrentPlayer(nextPlayer(g, cur));
    }
  }
  return g.result;
}

/**
 * Condições de fim por estado (depois de cada lance):
 * - lastKing: sobrou um jogador ou time com rei → checkmate
 *   (em 2p o mate já foi decidido pelo `resolveGame`; aqui cobre a captura).
 * - score: 0 reis, ou no máximo 1 lado com peças em jogo → melhor pontuação
 *   (empate técnico entre os melhores → winner null).
 */
export function checkEnd(g: EngineGame): GameResult | null {
  if (g.result) return g.result;
  const n = g.board.numPlayers;
  const teams = g.board.teams;
  const active = Array.from({ length: n }, (_, i) => i).filter((p) =>
    inGame(g, p) && (!teams || !g.time.flagged[p])
  );
  const sides = (players: number[]) => teams ? new Set(players.map(p => teams[p])).size : players.length;
  if (g.board.duckChess) {
    const kings = active.filter((player) => !g.time.flagged[player] && g.board.hasKing(player));
    if (sides(kings) === 1) {
      recordResult(g, { type: "duck", winner: kings[0], reason: "capture", at: new Date().toISOString() });
    }
    return g.result;
  }
  if (g.rules.victory === "lastKing") {
    const kings = active.filter((p) => g.board.hasKing(p));
    if (sides(kings) === 1) {
      recordResult(g, {
        type: "checkmate",
        winner: kings[0],
        mated:
          g.eliminated.length > 0
            ? g.eliminated[g.eliminated.length - 1]
            : null,
        at: new Date().toISOString(),
      });
    } else if (kings.length >= 2 && insufficientMaterial(g.board, kings.length) &&
        (n === 2 || !kings.some(p => isInCheck(g.board, p)))) {
      recordResult(g, { type: "draw", reason: "material", at: new Date().toISOString() });
    }
  } else {
    const kingsLeft = active.filter((p) => g.board.hasKing(p)).length;
    // Continuar sem rei mantém o direito aos pontos, mas um time sem
    // nenhuma peça jamais poderá voltar a jogar. Não deixar os aliados
    // restantes jogando entre si indefinidamente.
    const contenders = teams && g.rules.kingless === "continue"
      ? active.filter(p => !g.board.iterPieces(p).next().done)
      : active;
    if (kingsLeft === 0 || sides(contenders) <= 1) {
      const pool =
        active.length > 0
          ? active
          : Array.from({ length: n }, (_, i) => i);
      let winner: number | null = null;
      let best = -Infinity;
      let tie = false;
      const seen = new Set<number>();
      for (const p of pool) {
        if (teams && seen.has(teams[p])) continue;
        // A equipe ativa conserva os pontos ganhos pelos aliados eliminados.
        if (teams) seen.add(teams[p]);
        const s = teams ? teamScore(teams, g.scores, teams[p]) : g.scores[p] ?? 0;
        if (s > best + 1e-9) {
          best = s;
          winner = p;
          tie = false;
        } else if (Math.abs(s - best) <= 1e-9) {
          tie = true;
        }
      }
      if (tie) winner = null;
      recordResult(g, { type: "score", winner, at: new Date().toISOString() });
    }
  }
  return g.result;
}

export function teamScore(teams: readonly number[], scores: readonly number[], team: number): number {
  return scores.reduce((sum, score, p) => teams[p] === team ? sum + score : sum, 0);
}

/** Contexto do lance para a entrada de histórico (o `board.move` já aplicado). */
export interface MoveContext {
  from: readonly number[];
  to: readonly number[];
  /** Tipo da peça após a jogada (pós-promoção, se houve). */
  piece: PieceKind;
  /** Tipo para o qual o peão promoveu (null = sem promoção). */
  promoted: PieceKind | null;
  /** Roque dessa jogada (a torre também se moveu). */
  castling?: { rookFrom: readonly number[]; rookTo: readonly number[] };
  /** En passant dessa jogada: casa do peão capturado. */
  capturedAt?: readonly number[];
  duck?: { from: readonly number[] | null; to: readonly number[] };
}

/**
 * Fluxo pós-lance (o `board.move` já foi aplicado):
 * 1) pontos de captura (captura de rei = eliminação, não captura);
 * 2) xeques novos do lance (quem NÃO estava em xeque antes e agora está);
 *    2+ novos = bônus de xeque múltiplo;
 * 3) sincroniza inertes, resolve a vez do próximo e checa fim;
 * 4) registra a entrada de histórico da jogada (e o evento final, se o
 *    lance terminou o jogo).
 */
export function applyMoveOutcome(
  g: EngineGame,
  mover: number,
  captured: { kind: PieceKind; player: number } | null,
  checkBefore: ReadonlySet<number>,
  moveCtx: MoveContext
): void {
  const board = g.board;
  g.lastMover = mover;
  const ptsBefore = g.scores[mover] ?? 0;
  const elimBefore = g.eliminated.length;
  const kingsBefore = Array.from(
    { length: board.numPlayers },
    (_, p) => board.hasKing(p)
  );
  let mateVictim: number | null = null;
  const removedPieces: HistoryRemoval[] = [];
  const scoringCapture = captured !== null && inGame(g, captured.player) &&
    !g.time.flagged[captured.player];
  if (scoringCapture && captured.kind !== "king" && captured.kind !== "duck" && captured.kind !== "wall") {
    applyScoreEvent(g, mover, {
      type: "capture",
      kind: captured.kind as ScoringPieceKind,
    });
  }
  if (board.duckChess && captured?.kind === "king") {
    if (board.numPlayers === 2) {
      recordResult(g, { type: "duck", winner: mover, reason: "capture", at: new Date().toISOString() });
    } else {
      const victim = captured.player;
      eliminatePlayer(g, victim, null, removedPieces);
      if (board.currentPlayer === victim) board.setCurrentPlayer(nextPlayer(g, victim));
    }
  } else if (captured !== null && captured.kind === "king") {
    // O rei já saiu do tabuleiro com o movimento — os pontos de mate são
    // do capturador (aqui `eliminatePlayer` não repete: sem rei no board).
    mateVictim = captured.player;
    if (scoringCapture) applyScoreEvent(g, mover, { type: "checkmate" });
    if (g.rules.victory === "score" && g.rules.kingless === "continue") {
      // Score + continue: o rei morre, mas o jogador continua sem rei —
      // sem eliminar nem remover peças; nada a fazer (o rei já saiu).
    } else {
      eliminatePlayer(g, captured.player, mover, removedPieces);
    }
  }
  const after = new Set(playersInCheck(board));
  const newChecks = [...after].filter((p) => !checkBefore.has(p) && !board.allied(p, mover));
  for (const _p of newChecks) {
    applyScoreEvent(g, mover, { type: "check" });
  }
  if (newChecks.length >= 2) {
    applyScoreEvent(g, mover, { type: "multiCheck" });
  }
  syncInert(g);
  // No Pato, a captura final tem prioridade sobre o afogamento do sobrevivente.
  if (board.duckChess || board.teams) checkEnd(g);
  resolveGame(g, removedPieces);
  checkEnd(g);
  // Xeque-mate causado por esta jogada: rei capturado, nova eliminação na
  // resolução (xeque parado atribuído a `lastMover`) ou o checkmate 2p.
  if (mateVictim === null) {
    if (g.eliminated.length > elimBefore) {
      mateVictim = g.eliminated[elimBefore]!;
    } else if (g.result?.type === "checkmate" && g.result.mated !== null) {
      mateVictim = g.result.mated;
    }
  }
  if (mateVictim === null) {
    // Continue: o rei pode ter morrido na resolução sem eliminação —
    // detecta por presença no tabuleiro.
    for (let p = 0; p < board.numPlayers; p++) {
      if (kingsBefore[p] && !board.hasKing(p)) {
        mateVictim = p;
        break;
      }
    }
  }
  const points = Math.round((g.scores[mover] - ptsBefore) * 100) / 100;
  const moveN = g.history.filter((h) => h.type === "move").length + 1;
  g.history.push({
    type: "move",
    n: moveN,
    from: [...moveCtx.from],
    to: [...moveCtx.to],
    player: mover,
    piece: moveCtx.piece,
    captured: captured !== null ? captured.kind : null,
    promoted: moveCtx.promoted,
    checks: newChecks,
    checkmate: board.duckChess ? null : mateVictim,
    ...(captured ? { capturedPlayer: captured.player } : {}),
    ...(removedPieces.length ? { removedPieces } : {}),
    points,
    ...(moveCtx.castling
      ? {
          castling: {
            rookFrom: [...moveCtx.castling.rookFrom],
            rookTo: [...moveCtx.castling.rookTo],
          },
        }
      : {}),
    ...(moveCtx.capturedAt
      ? { capturedAt: [...moveCtx.capturedAt] }
      : {}),
    ...(moveCtx.duck ? {
      duck: {
        from: moveCtx.duck.from === null ? null : [...moveCtx.duck.from],
        to: [...moveCtx.duck.to],
      },
    } : {}),
    at: new Date().toISOString(),
  });
  pushEndHistory(g);
}
