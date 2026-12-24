import { randomUUID } from "node:crypto";
import type { WebSocket } from "ws";
import { botTimeBudget, defaultBotMs, reserveBotThinkMs, type BotTask } from "../../core/src/bots";
import type { GameRecord, UserRecord } from "./types";
import { canRunReserve, effectiveReserveBot } from "./reserve-bot";

const JOB_MS = 12_000;
const RETRY_MS = 5_000;

interface Browser {
  id: string;
  device: string;
  enabled: boolean;
  continuous: boolean;
  threads: number;
  preferred: boolean;
  reserveTasks: boolean;
  stockfish: boolean;
  shareReserves: boolean;
  lastReport?: string;
  reportedAt?: number;
  owner: string;
  token: string;
  visible: boolean;
  retryAt: number;
  lease?: Lease;
}

interface Lease {
  task: BotTask;
  socket: WebSocket;
  browser: Browser;
  expiresAt: number;
  clockUpdatedAt: number;
}

export class BotDispatcher {
  private readonly browsers = new Map<WebSocket, Browser>();
  private readonly leases = new Map<string, Lease>();
  private readonly reservePC = new WeakMap<GameRecord, string>();

  constructor(
    private readonly games: ReadonlyMap<string, GameRecord>,
    private readonly users: ReadonlyMap<string, UserRecord>,
    private readonly isAdmin: (user: UserRecord) => boolean,
  ) {}

  message(socket: WebSocket, raw: string): void {
    let message;
    try { message = JSON.parse(raw); } catch { return; }
    if (message?.type === "bot-ready") {
      let current = this.browsers.get(socket);
      if (!current || current.token !== message.token) {
        this.disconnect(socket);
        if (typeof message.token !== "string" || !message.token) return;
        const owner = [...this.users.values()].find(user => user.sessionToken === message.token);
        if (!owner) return;
        current = { owner: owner.id, token: message.token, visible: false, retryAt: 0,
          id: randomUUID(), device: "web", enabled: true, continuous: false, threads: 1, preferred: false,
          reserveTasks: false, shareReserves: false, stockfish: false };
        this.browsers.set(socket, current);
      }
      current.visible = message.visible === true;
      current.enabled = message.enabled !== false;
      current.continuous = message.continuous === true;
      current.threads = Number.isInteger(message.threads) ? Math.max(1, Math.min(32, message.threads)) : 1;
      current.device = ["pc","android","termux"].includes(message.device) ? message.device : "web";
      current.reserveTasks = message.reserveTasks === true;
      current.stockfish = message.stockfish === true;
      current.shareReserves = current.device === "pc" && message.shareReserves === true;
      if (!current.enabled) {
        current.preferred = false;
        if (current.lease) this.release(current.lease);
      }
    } else if (message?.type === "bot-prefer") {
      const current = this.browsers.get(socket);
      if (!current || this.users.get(current.owner)?.sessionToken !== current.token) return;
      const own = [...this.browsers.values()].filter(b => b.owner === current.owner);
      if (message.id !== null && !own.some(b => b.id === message.id && b.enabled)) return;
      for (const b of own) b.preferred = b.id === message.id;
    } else if (message?.type === "bot-failed") {
      const lease = this.browsers.get(socket)?.lease;
      if (lease && lease.task.id === message.id) this.release(lease, true);
    }
  }

  disconnect(socket: WebSocket): void {
    const lease = this.browsers.get(socket)?.lease;
    if (lease) this.release(lease);
    this.browsers.delete(socket);
  }

  private release(lease: Lease, retry = false): void {
    this.leases.delete(lease.task.gameId);
    delete lease.browser.lease;
    if (retry) lease.browser.retryAt = Date.now() + RETRY_MS;
    if (lease.socket.readyState === lease.socket.OPEN) {
      lease.socket.send(JSON.stringify({ type: "bot-cancel", id: lease.task.id }));
    }
  }

  private reserveEligible(game: GameRecord, browser: Browser): boolean {
    const user = this.users.get(browser.owner);
    if (!user || !browser.enabled || !browser.reserveTasks) return false;
    const shared = browser.shareReserves && (game.creatorId === user.id || this.isAdmin(user));
    return canRunReserve(game, user, shared);
  }

  private valid(lease: Lease, game: GameRecord | undefined, now: number): boolean {
    if (!game || game.status !== "active" || now >= lease.expiresAt ||
        (lease.task.level === "stockfish" && !lease.browser.stockfish) ||
        lease.socket.readyState !== lease.socket.OPEN ||
        this.users.get(lease.browser.owner)?.sessionToken !== lease.browser.token) return false;
    const { player, historyLength, level } = lease.task;
    const slot = game.players[player];
    if (game.board.currentPlayer !== player || game.history.length !== historyLength ||
        game.time.updatedAt !== lease.clockUpdatedAt || !slot ||
        game.time.flagged[player] || game.eliminated.includes(player)) return false;
    if (lease.task.reserve) {
      const reserve = effectiveReserveBot(game);
      return !!reserve && slot.reserveTakenOver === true && reserve.level === level &&
        reserve.style === lease.task.style && reserveBotThinkMs(reserve) === lease.task.thinkMs &&
        reserve.maxNodes === lease.task.maxNodes && this.reserveEligible(game, lease.browser);
    }
    return !slot.reserveTakenOver && slot.botLevel === level && slot.userId === lease.browser.owner &&
      slot.botStyle === lease.task.style &&
      (slot.botThinkMs ?? defaultBotMs(level)) === lease.task.thinkMs && slot.botNodeLimit === lease.task.maxNodes;
  }

  invalidate(gameId: string, player: number): void {
    const lease = this.leases.get(gameId);
    if (lease?.task.player === player) this.release(lease);
  }

  permits(game: GameRecord, owner: string, id: unknown, reserve = false): boolean {
    const lease = this.leases.get(game.id);
    return !!lease && lease.task.id === id && lease.browser.owner === owner && !!lease.task.reserve === reserve && this.valid(lease, game, Date.now());
  }

  tick(): void {
    if (!this.browsers.size) return;
    const now = Date.now();
    for (const [socket, browser] of this.browsers) {
      if (socket.readyState !== socket.OPEN || this.users.get(browser.owner)?.sessionToken !== browser.token) {
        this.disconnect(socket);
      }
    }
    for (const lease of this.leases.values()) {
      if (!this.valid(lease, this.games.get(lease.task.gameId), now)) this.release(lease, now >= lease.expiresAt);
    }
    const groups = new Map<string, [WebSocket, Browser][]>();
    for (const [socket, browser] of this.browsers) {
      const choices = groups.get(browser.owner) ?? [];
      choices.push([socket, browser]);
      groups.set(browser.owner, choices);
    }
    const available = new Map<string, [WebSocket, Browser][]>();
    const enabled: [WebSocket, Browser][] = [];
    const priority = (b: Browser) => b.preferred ? 10 : b.device === "pc" ? 5 :
      b.device === "termux" ? 4 : b.device === "android" ? 3 : Number(b.visible);
    for (const [owner, all] of groups) {
      const active = all.filter(([, b]) => b.enabled && b.retryAt <= now)
        .sort((a, b) => priority(b[1]) - priority(a[1]));
      if (active.length) available.set(owner, active);
      enabled.push(...active);
      const leader = active[0]?.[1];
      const watch: [string, string][] = [];
      if (leader?.continuous) {
        for (const game of this.games.values()) {
          if (game.status === "active" && !game.board.duckChess && game.players.some(p =>
            p.userId === owner && !p.reserveTakenOver && (p.botLevel === "mestre" || p.botLevel === "estrategista"))) {
            watch.push([game.id, game.history.length + "/" + game.lastUpdatedAt]);
          }
        }
      }
      const devices = all.map(([, b]) => ({ id: b.id, device: b.device, enabled: b.enabled,
        continuous: b.continuous, threads: b.threads, game: b.lease?.task.gameId }));
      for (const [socket, b] of all) {
        const report = JSON.stringify({ type: "bot-fleet", self: b.id, devices,
          preferred: all.find(([, item]) => item.preferred)?.[1].id ?? null, watch: b === leader ? watch : [] });
        if (report !== b.lastReport || now - (b.reportedAt ?? 0) > 15000) {
          socket.send(report);
          b.lastReport = report;
          b.reportedAt = now;
        }
      }
    }
    if (!available.size) return;
    const pending = [...this.games.values()].filter((game) => game.status === "active" &&
      !this.leases.has(game.id) && (game.players[game.board.currentPlayer]?.reserveTakenOver ||
        game.players[game.board.currentPlayer]?.botLevel));
    pending.sort((a, b) => a.lastUpdatedAt.localeCompare(b.lastUpdatedAt));
    for (const game of pending) {
      const player = game.board.currentPlayer;
      const slot = game.players[player];
      if (!slot || game.time.flagged[player] || game.eliminated.includes(player)) continue;
      if (slot.reserveTakenOver) {
        const settings = effectiveReserveBot(game);
        if (!settings) continue;
        const hosts = enabled.filter(([, browser]) =>
          (settings.level !== "stockfish" || browser.stockfish) && this.reserveEligible(game, browser));
        const pcs = hosts.filter(([, browser]) => browser.device === "pc");
        const pinned = pcs.find(([, browser]) => browser.id === this.reservePC.get(game));
        const idle = pinned ?? (pcs.length ? pcs : hosts)
          .sort(([, a], [, b]) => priority(b) - priority(a)).find(([, browser]) => !browser.lease);
        if (!idle || idle[1].lease) continue;
        if (idle[1].device === "pc") this.reservePC.set(game, idle[1].id);
        const thinkMs = reserveBotThinkMs(settings);
        this.assign(game, idle, {
          reserve: true, level: settings.level, thinkMs, style: settings.style, maxNodes: settings.maxNodes,
        }, now, thinkMs);
        continue;
      }
      if (!slot.botLevel || !slot.userId) continue;
      const idle = available.get(slot.userId)?.find(([, browser]) =>
        !browser.lease && (slot.botLevel !== "stockfish" || browser.stockfish));
      if (!idle) continue;
      const thinkMs = slot.botThinkMs ?? defaultBotMs(slot.botLevel);
      const budget = botTimeBudget({ ...game.time, serverNow: now }, player, slot.botLevel, thinkMs);
      this.assign(game, idle, {
        level: slot.botLevel, thinkMs, maxNodes: slot.botNodeLimit, style: slot.botStyle,
      }, now, budget);
    }
  }

  private assign(
    game: GameRecord,
    [socket, browser]: [WebSocket, Browser],
    settings: Pick<BotTask, "level" | "thinkMs" | "style" | "maxNodes" | "reserve">,
    now: number,
    budget: number,
  ): void {
    const task: BotTask = {
      type: "bot-task", id: randomUUID(), gameId: game.id,
      player: game.board.currentPlayer, historyLength: game.history.length, ...settings,
    };
    const lease = {
      task, socket, browser,
      expiresAt: now + Math.max(JOB_MS, budget + (settings.level === "stockfish" ? 25_000 : 7000)),
      clockUpdatedAt: game.time.updatedAt,
    };
    browser.lease = lease;
    this.leases.set(game.id, lease);
    socket.send(JSON.stringify(task));
  }
}
