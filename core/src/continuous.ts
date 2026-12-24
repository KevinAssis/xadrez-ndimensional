import { botHistoryLength, hasDeepSearch, type BotLevel, type BotPosition, type BotStyle, type ReserveBotConfig } from "./bots";
import { forecastKey, type Forecast, type ForecastRequest, type Launch } from "./ponder";
import type { TimeState } from "./types";

export interface HostedGame extends BotPosition {
  id: string;
  status: string;
  time: TimeState & { serverNow?: number };
  reserveBot?: ReserveBotConfig | null;
  players: { userId: string | null; reserveTakenOver?: boolean; botLevel?: BotLevel | null; botStyle?: BotStyle | null;
    botThinkMs?: number | null; botNodeLimit?: number | null }[];
}

export interface Fleet {
  type: "bot-fleet";
  self: string;
  preferred: string | null;
  watch: [string, string][];
  devices: { id: string; device: string; threads: number; continuous: boolean; enabled: boolean; game?: string }[];
}

export function publicPosition(g: HostedGame, fullHistory = false): BotPosition {
  return { board: g.board, rules: g.rules, scores: g.scores, eliminated: g.eliminated,
    lastMover: g.lastMover, result: g.result, time: { flagged: g.time.flagged },
    history: fullHistory ? g.history : g.history.slice(-botHistoryLength(g.players.length)) };
}

interface Slot {
  game: string;
  player: number;
  level: BotLevel;
  style?: BotStyle;
  maxNodes?: number;
  position: BotPosition;
  turn: number;
  round: number;
  cursor: number;
  widths?: number[];
  distance: number;
}

interface Job { slot: Slot; line: number; stop: () => void }
interface Line { slot: Slot; line: number; result: Forecast }

export interface AnalysisStats { running: number; slots: number; ready: number; completed: number; hits: number }

/** Uma fila por aparelho. A busca da vez oficial tem preferência sobre qualquer hipótese. */
export class Continuous {
  private slots: Slot[] = [];
  private jobs = new Set<Job>();
  private lines: Line[] = [];
  private revisions = new Map<string, string>();
  private completed = 0;
  private hits = 0;
  private busy = false;
  private stopped = false;

  constructor(private owner: string, private threads: number, private launch: Launch,
    private update: (stats: AnalysisStats) => void) {}

  private report() {
    this.update({ running: this.jobs.size, slots: this.slots.length, ready: this.lines.length,
      completed: this.completed, hits: this.hits });
  }

  private cancel(job: Job) {
    this.jobs.delete(job);
    job.stop();
  }

  private remove(id: string) {
    for (const job of this.jobs) if (job.slot.game === id) this.cancel(job);
    this.slots = this.slots.filter(slot => slot.game !== id);
  }

  close() {
    this.stopped = true;
    for (const job of this.jobs) this.cancel(job);
    this.revisions.clear();
    this.lines = [];
    this.slots = [];
    this.report();
  }

  sync(watch: Fleet["watch"], read: (id: string) => Promise<HostedGame>) {
    if (this.stopped) return;
    const active = new Map(watch);
    for (const id of this.revisions.keys()) {
      if (active.has(id)) continue;
      this.revisions.delete(id);
      this.remove(id);
      this.lines = this.lines.filter(line => line.slot.game !== id);
    }
    for (const [id, revision] of active) {
      if (this.revisions.get(id) === revision) continue;
      this.remove(id);
      this.revisions.set(id, revision);
      void read(id).then(g => {
        if (this.revisions.get(id) === revision && g.id === id) this.observe(g);
      }).catch(() => {
        if (this.revisions.get(id) === revision) this.revisions.delete(id);
      });
    }
    this.fill();
  }

  observe(game: HostedGame) {
    if (this.stopped) return;
    this.remove(game.id);
    const position = publicPosition(game);
    const key = forecastKey(position);
    const turn = game.history.length;
    const allowed = (p: number) => game.status === "active" && !game.board.duckChess &&
      !game.time.flagged[p] && !game.eliminated.includes(p) && game.players[p]?.userId === this.owner && !game.players[p]?.reserveTakenOver &&
      hasDeepSearch(game.players[p].botLevel);
    // Uma previsão sobrevive se a posição real coincide com o ponto
    // correspondente do seu caminho, inclusive depois de vários lances.
    this.lines = this.lines.filter(({ slot, result }) => slot.game !== game.id ||
      (allowed(slot.player) && game.players[slot.player].botLevel === slot.level &&
       (game.players[slot.player].botStyle ?? undefined) === slot.style &&
       (game.players[slot.player].botNodeLimit ?? undefined) === slot.maxNodes &&
       (turn === slot.turn ? forecastKey(slot.position) === key : result.trail[turn-slot.turn-1] === key)));
    const order = game.board.turnOrder.filter(p => !game.eliminated.includes(p) && !game.time.flagged[p]);
    const current = order.indexOf(game.board.currentPlayer);
    for (let distance = 1; distance < order.length; distance++) {
      const player = order[(current + distance) % order.length];
      const info = game.players[player];
      if (!allowed(player) || !info.botLevel) continue;
      const slot: Slot = { game: game.id, position, player, turn, round: 0, cursor: 0, distance,
        level: info.botLevel, style: info.botStyle ?? undefined, maxNodes: info.botNodeLimit ?? undefined };
      this.slots.push(slot);
      // Reindexe a alternativa pelo adversário que ainda precisa jogar.
      for (const item of this.lines) {
        if (item.slot.game !== slot.game || item.slot.player !== player) continue;
        const passed = turn - item.slot.turn;
        const alt = (item.line - 1) % item.slot.distance - passed;
        const rank = Math.floor((item.line - 1) / item.slot.distance);
        item.line = !item.line || alt < 0 ? 0 : 1 + rank * distance + alt;
        item.result.trail = item.result.trail.slice(passed);
        item.result.widths = item.result.widths.slice(passed);
        item.slot = slot;
      }
    }
    this.fill();
  }

  official(busy: boolean) {
    this.busy = busy;
    if (busy && this.jobs.size >= this.threads) this.cancel([...this.jobs].at(-1)!);
    this.fill();
  }

  take(game: HostedGame, player: number) {
    const key = forecastKey(game);
    const matches = ({ slot }: Line) => slot.game === game.id && slot.player === player;
    const hit = this.lines.find(line => matches(line) && line.result.key === key);
    this.lines = this.lines.filter(line => !matches(line));
    if (hit) this.hits++;
    this.report();
    return hit?.result.memory;
  }

  private nextLine(slot: Slot) {
    const used = new Set<number>();
    for (const job of this.jobs) if (job.slot === slot) used.add(job.line);
    if (slot.round % 3 === 0 && !used.has(0)) return 0;
    // Para cada resposta alternativa, varie um oponente por vez. A largura
    // conhecida vem dos candidatos da última simulação do caminho principal.
    const limit = 1 + slot.distance * 239;
    for (let attempt = 0; attempt < limit; attempt++) {
      const line = slot.cursor++ % limit;
      if (used.has(line)) continue;
      if (!line) return line;
      const index = (line - 1) % slot.distance;
      const rank = Math.floor((line - 1) / slot.distance) + 1;
      if (rank < (slot.widths?.[index] ?? 32)) return line;
    }
    return undefined;
  }

  private fill() {
    if (this.stopped) return;
    const budget = this.threads - Number(this.busy);
    let skipped = 0;
    while (skipped < this.slots.length && this.jobs.size < budget) {
      const slot = this.slots.shift()!;
      this.slots.push(slot);
      // Volte à resposta principal e amplie gradualmente as alternativas.
      const line = this.nextLine(slot);
      if (line === undefined) { skipped++; continue; }
      skipped = 0;
      const round = slot.round++;
      const rank = line ? 1 + Math.floor((line-1) / slot.distance) : 0;
      const previous = this.lines.find(item => item.slot === slot && item.line === line)?.result;
      const request: ForecastRequest = {
        position: slot.position, player: slot.player, level: slot.level, style: slot.style,
        maxNodes: slot.maxNodes, rank, alternativeTurn: line ? (line-1) % slot.distance : 0,
        ms: Math.min(20_000, 1200 + 350 * round),
        previous: previous && { key: previous.key, memory: previous.memory },
      };
      const job: Job = { slot, line, stop: () => {} };
      this.jobs.add(job);
      const receive = (result?: Forecast) => {
        if (!this.jobs.delete(job)) return;
        job.stop();
        if (result) {
          this.completed++;
          if (line === 0) slot.widths = result.widths;
          const same = (item: Line) => item.slot.game === slot.game && item.slot.player === slot.player &&
            item.result.key === result.key;
          if (!this.lines.some(item => same(item) && item.result.depth > result.depth)) {
            this.lines = this.lines.filter(item => !same(item));
            this.lines.push({ slot, line, result });
            let entries = this.lines.reduce((n, item) => n + item.result.memory.entries.size, 0);
            while (this.lines.length > 32 || entries > 24000) entries -= this.lines.shift()!.result.memory.entries.size;
          }
        }
        this.fill();
      };
      try {
        job.stop = this.launch(request, receive);
      } catch {
        // Falta de recursos para iniciar outra thread não impede a vez oficial.
        this.jobs.delete(job);
        break;
      }
    }
    this.report();
  }
}
