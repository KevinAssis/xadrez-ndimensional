import { randomUUID } from "node:crypto";
import type { WebSocket } from "ws";
import { botTimeBudget, DEFAULT_STRATEGIST_MS, type BotTask } from "../../core/src/bots";
import type { GameRecord, UserRecord } from "./types";

const JOB_MS = 12_000;
const RETRY_MS = 5_000;

interface Browser {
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
      const current = this.browsers.get(socket);
      if (current && current.token === message.token) {
        current.visible = message.visible === true;
        return;
      }
      this.disconnect(socket);
      if (typeof message.token !== "string" || !message.token) return;
      const owner = [...this.users.values()].find((user) => user.sessionToken === message.token);
      if (owner) this.browsers.set(socket, {
        owner: owner.id, token: message.token, visible: message.visible === true, retryAt: 0,
      });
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
      game.time.updatedAt === lease.clockUpdatedAt && slot?.botLevel === level && slot.userId === lease.browser.owner &&
      (level !== "estrategista" || ((slot.botThinkMs ?? DEFAULT_STRATEGIST_MS) === lease.task.thinkMs && slot.botNodeLimit === lease.task.maxNodes));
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
    const available = new Map<string, [WebSocket, Browser][]>();
    for (const [socket, browser] of this.browsers) {
      if (browser.lease || browser.retryAt > now) continue;
      const choices = available.get(browser.owner) ?? [];
      choices.push([socket, browser]);
      available.set(browser.owner, choices);
    }
    if (!available.size) return;
    for (const choices of available.values()) choices.sort((a, b) => Number(b[1].visible) - Number(a[1].visible));
    const pending = [...this.games.values()].filter((game) => game.status === "active" &&
      !this.leases.has(game.id) && game.players[game.board.currentPlayer]?.botLevel);
    pending.sort((a, b) => a.lastUpdatedAt.localeCompare(b.lastUpdatedAt));
    for (const game of pending) {
      if (!available.size) break;
      const player = game.board.currentPlayer;
      const slot = game.players[player];
      if (!slot?.botLevel || !slot.userId || game.time.flagged[player]) continue;
      const choices = available.get(slot.userId);
      const idle = choices?.shift();
      if (!idle) continue;
      if (!choices?.length) available.delete(slot.userId);
      const [socket, browser] = idle;
      const task: BotTask = {
        type: "bot-task", id: randomUUID(), gameId: game.id,
        player, historyLength: game.history.length, level: slot.botLevel,
      };
      if (slot.botLevel === "estrategista") {
        task.thinkMs = slot.botThinkMs ?? DEFAULT_STRATEGIST_MS;
        task.maxNodes = slot.botNodeLimit;
      }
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
