import { botMoveBody, botPaceMs, botTimeBudget, defaultBotMs, hasDeepSearch, reserveBotThinkMs,
  type BotDecision, type BotLevel, type BotTask } from "./bots";
import { Continuous, publicPosition, type AnalysisStats, type Fleet, type HostedGame } from "./continuous";
import { Ponder, type Launch } from "./ponder";
import type { ThinkRequest } from "./think";

export interface ThinkWorker {
  run(request: ThinkRequest, done: (decision: BotDecision) => void, fail: () => void): void;
  stop(): void;
}

export interface ServiceSettings {
  owner: string;
  memory: boolean;
  mode: "off" | "short" | "continuous";
  threads: number;
}

interface Client {
  api(path: string, body?: object): Promise<HostedGame>;
  fail(id: string): void;
  worker(level: BotLevel, reserve?: boolean): ThinkWorker;
  launch: Launch;
  stats(value: AnalysisStats): void;
  current(task?: BotTask): void;
}

export class BotService {
  private active?: BotTask;
  private worker?: ThinkWorker;
  private workerUsesStockfish = false;
  private continuous?: Continuous;
  private short?: { key: string; pool: Ponder };
  private closed = false;
  private visible = true;

  constructor(private settings: ServiceSettings, private client: Client) {
    if (settings.mode === "continuous") {
      this.continuous = new Continuous(settings.owner, settings.threads, client.launch, client.stats);
    }
  }

  watch(fleet: Fleet) {
    this.continuous?.sync(fleet.watch, id => this.client.api("/games/" + encodeURIComponent(id)));
  }

  visibility(visible: boolean) {
    this.visible = visible;
    if (!visible) this.stopShort();
  }

  private stopShort() {
    this.short?.pool.clear();
    this.short = undefined;
  }

  close() {
    this.closed = true;
    this.continuous?.close();
    this.stopShort();
    this.worker?.stop();
    this.worker = undefined;
    if (this.active) this.client.fail(this.active.id);
    this.finish();
  }

  private finish() {
    this.active = undefined;
    this.client.current();
    this.continuous?.official(false);
  }

  cancel(id: string, failed = false) {
    if (this.active?.id !== id) return;
    if (failed) this.client.fail(id);
    this.worker?.stop();
    this.worker = undefined;
    this.finish();
  }

  async run(task: BotTask) {
    if (this.closed || this.active) return this.client.fail(task.id);
    this.active = task;
    this.client.current(task);
    this.continuous?.official(true);
    const path = "/games/" + encodeURIComponent(task.gameId);
    const start = Date.now();
    try {
      const g = await this.client.api(path);
      if (this.active !== task) return;
      const player = task.player, slot = g.players[player];
      const reserve = g.reserveBot;
      const matchingBot = task.reserve
        ? slot?.reserveTakenOver && reserve && reserve.level === task.level &&
          reserve.style === task.style && reserveBotThinkMs(reserve) === task.thinkMs &&
          reserve.maxNodes === task.maxNodes
        : slot?.userId === this.settings.owner && !slot.reserveTakenOver && slot.botLevel === task.level &&
          (slot.botStyle ?? undefined) === task.style &&
          (task.thinkMs === undefined || ((slot.botThinkMs ?? defaultBotMs(task.level)) === task.thinkMs &&
            (slot.botNodeLimit ?? undefined) === task.maxNodes));
      if (g.id !== task.gameId || g.status !== "active" || g.board.currentPlayer !== player ||
          g.history.length !== task.historyLength || !matchingBot || g.time.flagged[player] || g.eliminated.includes(player)) {
        this.cancel(task.id, true);
        return;
      }
      const key = !task.reserve && this.settings.memory && hasDeepSearch(task.level) && !g.board.duckChess
        ? JSON.stringify([this.settings.owner, task.gameId, player]) : undefined;
      const forecast = task.reserve ? undefined :
        key && this.short?.key === key ? this.short.pool.consume(g)?.memory : this.continuous?.take(g, player);
      this.stopShort();
      const stockfish = task.level === "stockfish";
      if (this.workerUsesStockfish !== stockfish || (task.reserve && !stockfish)) {
        this.worker?.stop();
        this.worker = undefined;
      }
      this.workerUsesStockfish = stockfish;
      const worker = this.worker ??= this.client.worker(task.level, task.reserve);
      const budget = task.reserve ? task.thinkMs! : botTimeBudget(g.time, player, task.level, task.thinkMs);
      const spent = Date.now() - start;
      worker.run({
        position: publicPosition(g, stockfish), memoryKey: key, forecast, level: task.level, style: task.style,
        maxMs: task.reserve ? budget : Math.max(1, budget - spent),
        maxNodes: task.maxNodes, timed: task.thinkMs !== undefined,
        paceMs: task.reserve ? 0 : Math.max(0, botPaceMs(g.time, player) - spent),
      }, async decision => {
        if (this.active !== task) return;
        if (!decision.move) return this.cancel(task.id, true);
        if (!key && !stockfish) { worker.stop(); this.worker = undefined; }
        try {
          const after = await this.client.api(path + "/move", {
            ...botMoveBody(decision.move, task.historyLength, player), botJobId: task.id,
          });
          if (this.active !== task) return;
          this.finish();
          if (key && this.visible && this.settings.mode === "short" && after.status === "active" &&
              after.board.currentPlayer !== player && !after.players[after.board.currentPlayer].botLevel) {
            const pool = new Ponder(Math.min(this.settings.threads, 2), 1500, this.client.launch);
            this.short = { key, pool };
            pool.start({ position: publicPosition(after), player, level: task.level, style: task.style,
              timed: task.thinkMs !== undefined, maxNodes: task.maxNodes });
          }
        } catch { this.cancel(task.id, true); }
      }, () => this.cancel(task.id, true));
    } catch { this.cancel(task.id, true); }
  }
}
