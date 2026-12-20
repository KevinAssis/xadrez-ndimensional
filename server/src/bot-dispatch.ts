import { randomUUID } from "node:crypto";
import type { WebSocket } from "ws";
import { botTimeBudget, defaultBotMs, type BotTask } from "../../core/src/bots";
import type { GameRecord, UserRecord } from "./types";

const JOB_MS = 12_000;
const RETRY_MS = 5_000;

interface Browser {
  id: string;
  device: string;
  enabled: boolean;
  continuous: boolean;
  threads: number;
  preferred: boolean;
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

  constructor(
    private readonly games: ReadonlyMap<string, GameRecord>,
    private readonly users: ReadonlyMap<string, UserRecord>,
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
          id: randomUUID(), device: "web", enabled: true, continuous: false, threads: 1, preferred: false };
        this.browsers.set(socket, current);
      }
      current.visible = message.visible === true;
      current.enabled = message.enabled !== false;
      current.continuous = message.continuous === true;
      current.threads = Number.isInteger(message.threads) ? Math.max(1, Math.min(32, message.threads)) : 1;
      current.device = ["pc","android","termux"].includes(message.device) ? message.device : "web";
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

  private valid(lease: Lease, game: GameRecord | undefined, now: number): boolean {
    if (!game || game.status !== "active" || now >= lease.expiresAt ||
        lease.socket.readyState !== lease.socket.OPEN ||
        this.users.get(lease.browser.owner)?.sessionToken !== lease.browser.token) return false;
    const { player, historyLength, level } = lease.task;
    const slot = game.players[player];
    return game.board.currentPlayer === player && game.history.length === historyLength &&
      game.time.updatedAt === lease.clockUpdatedAt && !slot?.reserveTakenOver && slot?.botLevel === level && slot.userId === lease.browser.owner &&
      slot.botStyle === lease.task.style &&
      (slot.botThinkMs ?? defaultBotMs(level)) === lease.task.thinkMs && slot.botNodeLimit === lease.task.maxNodes;
  }

  invalidate(gameId: string, player: number): void {
    const lease = this.leases.get(gameId);
    if (lease?.task.player === player) this.release(lease);
  }

  permits(game: GameRecord, owner: string, id: unknown): boolean {
    const lease = this.leases.get(game.id);
    return !!lease && lease.task.id === id && lease.browser.owner === owner && this.valid(lease, game, Date.now());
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
    const priority = (b: Browser) => b.preferred ? 10 : b.device === "pc" ? 5 :
      b.device === "termux" ? 4 : b.device === "android" ? 3 : Number(b.visible);
    for (const [owner, all] of groups) {
      const active = all.filter(([, b]) => b.enabled && b.retryAt <= now)
        .sort((a, b) => priority(b[1]) - priority(a[1]));
      const idle = active.filter(([, b]) => !b.lease);
      if (idle.length) available.set(owner, idle);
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
      !this.leases.has(game.id) && game.players[game.board.currentPlayer]?.botLevel);
    pending.sort((a, b) => a.lastUpdatedAt.localeCompare(b.lastUpdatedAt));
    for (const game of pending) {
      if (!available.size) break;
      const player = game.board.currentPlayer;
      const slot = game.players[player];
      if (!slot?.botLevel || slot.reserveTakenOver || !slot.userId || game.time.flagged[player]) continue;
      const choices = available.get(slot.userId);
      const idle = choices?.shift();
      if (!idle) continue;
      if (!choices?.length) available.delete(slot.userId);
      const [socket, browser] = idle;
      const task: BotTask = {
        type: "bot-task", id: randomUUID(), gameId: game.id,
        player, historyLength: game.history.length, level: slot.botLevel,
        thinkMs: slot.botThinkMs ?? defaultBotMs(slot.botLevel),
        maxNodes: slot.botNodeLimit, style: slot.botStyle,
      };
      const budget = botTimeBudget({ ...game.time, serverNow: now }, player, slot.botLevel, task.thinkMs);
      const lease = {
        task, socket, browser, expiresAt: now + Math.max(JOB_MS, budget + 7000), clockUpdatedAt: game.time.updatedAt,
      };
      browser.lease = lease;
      this.leases.set(game.id, lease);
      socket.send(JSON.stringify(task));
    }
  }
}
