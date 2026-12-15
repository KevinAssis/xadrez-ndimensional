import { equals } from "./math";
import { Board } from "./board";
import { BotMemory, chooseBotMove, hasDeepSearch, playBotMove,
  type BotLevel, type BotMove, type BotPosition, type BotStyle } from "./bots";
import type { EngineGame } from "./engine";

export interface ForecastRequest {
  position: BotPosition;
  player: number;
  level: BotLevel;
  style?: BotStyle;
  rank: number;
  ms: number;
  maxNodes?: number;
  timed?: boolean;
  alternativeTurn?: number;
  previous?: Pick<Forecast, "key" | "memory">;
}

export interface Forecast {
  key: string;
  memory: ReturnType<BotMemory["snapshot"]>;
  trail: string[];
  widths: number[];
  depth: number;
  turns: number;
  nodes: number;
}

export function forecastKey(position: BotPosition): string {
  return JSON.stringify([Board.fromSnapshot(position.board).searchKey(), position.lastMover,
    position.eliminated, position.time.flagged, position.scores, position.board.turnOrder,
    position.board.teams, position.board.sizes, position.board.promotions, position.board.promotionOptions, position.rules]);
}

/** Cada worker tenta uma primeira resposta diferente e projeta os demais
 * jogadores na ordem real. Nenhum lance simulado pode ser enviado ao servidor. */
export function forecast(request: ForecastRequest): Forecast | undefined {
  const { position, player, level, rank, ms, style, maxNodes } = request;
  if (!hasDeepSearch(level) || position.board.duckChess || position.result ||
      position.time.flagged[player] || position.eliminated.includes(player) ||
      position.board.currentPlayer === player) return;
  const deadline = Date.now() + ms;
  const game: EngineGame = { ...position, board: Board.fromSnapshot(position.board),
    time: { flagged: [...position.time.flagged] }, scores: [...position.scores], eliminated: [...position.eliminated],
    history: [], drawProposal: null, scoreLog: [] };
  const snapshot = (): BotPosition => ({ ...game, board: game.board.snapshot(), history: [...position.history, ...game.history] });
  const trail: string[] = [];
  const widths: number[] = [];
  let turns = 0;
  while (game.board.currentPlayer !== player) {
    if (turns >= game.board.numPlayers || Date.now() >= deadline) return;
    const alternatives: { move: BotMove; score: number }[] = [];
    const decision = chooseBotMove(snapshot(), "tatico", {
      maxNodes: 240, maxMs: Math.min(ms / 3, deadline - Date.now()), random: () => 0,
      onCandidate: (move, score) => alternatives.push({ move, score }),
    });
    let move = decision.move;
    if (!move) return;
    widths.push(alternatives.length);
    if (turns === (request.alternativeTurn ?? 0) && rank > 0) {
      const best = move;
      const others = alternatives.filter(({ move: other }) => !equals(other.from, best.from) ||
        !equals(other.to, best.to) || other.promotionKind !== best.promotionKind);
      const alternative = others.sort((a, b) => b.score - a.score)[rank - 1];
      if (!alternative) return;
      move = alternative.move;
    }
    playBotMove(game, move);
    if (game.result || game.eliminated.includes(player)) return;
    trail.push(forecastKey(snapshot()));
    turns++;
  }
  const future = snapshot();
  const memory = new BotMemory();
  const key = trail[trail.length - 1];
  if (key === request.previous?.key) memory.absorb(request.previous.memory);
  const remaining = deadline - Date.now();
  if (remaining <= 0) return;
  const decision = chooseBotMove(future, level, {
    maxNodes, memory, style, timed: request.timed ?? true, maxMs: remaining, random: () => 0,
  });
  if (!memory.size) return;
  return { key, trail, widths, depth: decision.depth, memory: memory.snapshot(), turns, nodes: decision.nodes };
}

export type Launch = (request: ForecastRequest, receive: (result?: Forecast) => void) => () => void;

/** Uma partida e vaga por grupo. Conserva previsões completas enquanto os
 * adversários jogam, inclusive se a hipótese só se confirmar vários lances depois. */
export class Ponder {
  private pending = new Set<() => void>();
  private ready = new Map<string, Forecast>();
  private source?: string;

  constructor(private threads: number, private ms: number, private launch: Launch) {}

  private cancel() {
    for (const stop of this.pending) stop();
    this.pending.clear();
    this.source = undefined;
  }

  clear() {
    this.cancel();
    this.ready.clear();
  }

  start(request: Omit<ForecastRequest, "rank" | "ms">) {
    const key = forecastKey(request.position);
    if (this.source === key) return;
    this.cancel();
    this.source = key;
    for (let rank = 0; rank < this.threads; rank++) {
      const stop = this.launch({ ...request, rank, ms: this.ms }, result => {
        if (!this.pending.delete(stop)) return;
        stop();
        if (!result) return;
        this.ready.delete(result.key);
        this.ready.set(result.key, result);
        if (this.ready.size > this.threads * 2) this.ready.delete(this.ready.keys().next().value!);
      });
      this.pending.add(stop);
    }
  }

  consume(position: BotPosition) {
    const match = this.ready.get(forecastKey(position));
    this.clear();
    return match;
  }
}
