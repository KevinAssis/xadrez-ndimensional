import { BotService } from "../../core/src/bot-service";
import { browserStockfishWorker } from "../../web/src/stockfish-worker";
import type { HostedGame } from "../../core/src/continuous";
import { displayMs, isClockPaused } from "../../core/src/time";
import type { TimeState } from "../../core/src/types";
import { api, settings } from "./common";

interface Turn {
  id: string;
  name: string;
  status: "pre" | "active";
  slots: number[];
  player: number;
  ply: number;
  time: TimeState;
  serverNow: number;
}
interface Invitation {
  id: string;
  gameId: string;
  gameName: string;
  creatorName: string;
}
interface TimedTurn extends Turn { received: number }
interface Reminder { turn: string; lastAlert: number; low: boolean }
interface ReminderState {
  scope: string;
  daily: string;
  games: Record<string, Reminder>;
  invitations?: string[];
}
const ACTIVE_POLL_MS = 60000;
const OFFLINE_POLL_MS = 15000;
let config = settings();
let epoch = 0;
let socket: WebSocket | null = null;
let socketRetry = 0;
let lastSync = -Infinity;
let pendingRefresh = false;
let syncing = false;
let lastStatus = "";
let playerTurns: TimedTurn[] = [];
let playerSynced = false;
let watched = new Set<string>();
let invitedGames = new Set<string>();
let reminders: ReminderState = JSON.parse(Android.reminders()) as ReminderState;
const stamp = (g: Turn) => [g.id, g.ply, g.player, g.time.updatedAt].join(":");

function status(text: string) {
  if (lastStatus === text) return;
  lastStatus = text;
  Android.status(text);
}
function persistReminders() { Android.saveReminders(JSON.stringify(reminders)); }
function scopeReminders() {
  const scope = config.server + "/" + (config.player?.name ?? "");
  if (scope !== reminders.scope) {
    for (const id of Object.keys(reminders.games ?? {})) cancelTurnAlerts(id);
    for (const id of reminders.invitations ?? []) Android.cancelAlert("invite:" + id);
    Android.cancelAlert("daily");
    reminders = { scope, daily: "", games: {} };
    persistReminders();
  }
}

function cancelTurnAlerts(id: string) {
  Android.cancelAlert("turn:" + id);
  Android.cancelAlert("clock:" + id);
}

function mine(g: Turn) {
  return g.status === "active" && g.slots.includes(g.player) && !g.time.flagged[g.player];
}

function alertTurns() {
  if (!config.player || !playerSynced || !Android.canNotify(false)) return;
  const pending = playerTurns.filter(mine);
  const currentIds = new Set(pending.map((g) => g.id));
  let changed = false;
  for (const id of Object.keys(reminders.games)) {
    if (!currentIds.has(id)) {
      cancelTurnAlerts(id);
      delete reminders.games[id];
      changed = true;
    }
  }
  const now = Date.now();
  const local = new Date(now);
  const when = [local.getHours(), local.getMinutes()].map((n) => String(n).padStart(2, "0")).join(":");
  const day = [local.getFullYear(), local.getMonth() + 1, local.getDate()].join("-");
  for (const game of pending) {
    let seen = reminders.games[game.id];
    const turn = stamp(game);
    if (!seen || seen.turn !== turn) {
      cancelTurnAlerts(game.id);
      seen = reminders.games[game.id] = { turn, lastAlert: now, low: false };
      if (config.alerts.turn) Android.alert("turn:" + game.id, "Sua vez", game.name, config.server, game.id);
      changed = true;
    } else if (config.alerts.remind > 0 && now - seen.lastAlert >= config.alerts.remind * 60000) {
      Android.alert("turn:" + game.id, "A partida está esperando sua jogada", game.name, config.server, game.id);
      seen.lastAlert = now;
      changed = true;
    }
    if (config.alerts.low > 0 && game.time.control.kind !== "none") {
      const serverNow = game.serverNow + performance.now() - game.received;
      if (isClockPaused(game.time.control, serverNow)) {
        if (seen.low) {
          Android.cancelAlert("clock:" + game.id);
          seen.low = false;
          changed = true;
        }
        continue;
      }
      if (seen.low) continue;
      const remaining = displayMs(game.time, game.player, game.player, serverNow);
      if (remaining > 0 && remaining <= config.alerts.low * 60000) {
        const seconds = Math.ceil(remaining / 1000);
        const time = seconds >= 60 ? `${Math.floor(seconds / 60)} min e ${seconds % 60} s` : `${seconds} s`;
        Android.alert("clock:" + game.id, "Seu relógio está acabando", `${game.name} · restam ${time}`, config.server, game.id);
        seen.low = true;
        changed = true;
      }
    }
  }
  if (config.alerts.daily && pending.length && reminders.daily !== day && when >= config.alerts.dailyTime) {
    Android.alert("daily", "Partidas pendentes", `É sua vez em ${pending.length} ${pending.length === 1 ? "partida" : "partidas"}.`,
      config.server, pending.length === 1 ? pending[0].id : null);
    reminders.daily = day;
    changed = true;
  }
  if (!pending.length) Android.cancelAlert("daily");
  if (changed) persistReminders();
}

function alertInvitations(invitations: Invitation[]) {
  invitedGames = new Set(invitations.map(({ gameId }) => gameId));
  const seen = new Set(reminders.invitations ?? []);
  const pending = new Set(invitations.map(({ id }) => id));
  let changed = false;
  for (const id of seen) {
    if (!pending.has(id)) {
      Android.cancelAlert("invite:" + id);
      seen.delete(id);
      changed = true;
    }
  }
  if (Android.canNotify(true)) {
    for (const { id, gameId, gameName, creatorName } of invitations) {
      if (seen.has(id)) continue;
      Android.alert("invite:" + id, "Convite para jogar Xadrez", creatorName + " convidou você para " + gameName,
        config.server, gameId);
      seen.add(id);
      changed = true;
    }
  }
  if (changed) {
    reminders.invitations = [...seen];
    persistReminders();
  }
}

let bots: BotService | undefined;
let playing = false, running = 0;

function startBots(ws: WebSocket) {
  const { player, server, bots: options } = config;
  if (!options.enabled || !player?.token || typeof Worker === "undefined") return;
  const host = new URL(server).hostname;
  if (server.startsWith("http:") && server !== config.approvedHttp &&
      !["127.0.0.1", "localhost", "10.0.2.2"].includes(host)) return;
  const threads = options.continuous ? Math.min(8, Math.max(1, options.threads)) : 1;
  bots = new BotService({ owner: player.id, threads, memory: true, mode: options.continuous ? "continuous" : "off" }, {
    api: (path, body) => api<HostedGame>(server, path, player.token, body),
    fail: id => { if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: "bot-failed", id })); },
    current: task => { playing = !!task; },
    stats: stats => { running = stats.running; },
    worker(level) {
      if (level === "stockfish") return browserStockfishWorker();
      const worker = new Worker("bot.worker.js");
      return {
        run(request, done, fail) {
          worker.onmessage = e => done(e.data);
          worker.onerror = fail;
          worker.postMessage(request);
        },
        stop: () => worker.terminate(),
      };
    },
    launch(request, receive) {
      const worker = new Worker("ponder.worker.js");
      worker.onmessage = e => receive(e.data);
      worker.onerror = () => receive();
      worker.postMessage(request);
      return () => worker.terminate();
    },
  });
  ws.send(JSON.stringify({ type: "bot-ready", token: player.token, device: "android", visible: true,
    enabled: true, reserveTasks: true, stockfish: typeof WebAssembly !== "undefined",
    continuous: options.continuous, threads }));
}

function connect() {
  if (!config.server || !config.player || socket || Date.now() < socketRetry) return;
  try {
    const ws = new WebSocket(config.server.replace(/^http/, "ws") + "/api/ws");
    socket = ws;
    ws.onopen = () => { if (socket === ws) { startBots(ws); void refresh(); } };
    ws.onmessage = ({ data }) => {
      if (socket !== ws) return;
      try {
        const event = JSON.parse(String(data));
        if (event.type === "bot-task") void bots?.run(event);
        if (event.type === "bot-cancel") bots?.cancel(event.id);
        if (event.type === "bot-fleet") bots?.watch(event);
        if (event.type === "games" || (event.type === "invitations" && config.alerts.invitation) ||
            (event.type === "game" && (watched.has(event.id) || invitedGames.has(event.id)))) void refresh();
      } catch { /* Eventos desconhecidos podem ser ignorados. */ }
    };
    ws.onclose = () => {
      if (socket !== ws) return;
      bots?.close();
      bots = undefined;
      socket = null;
      socketRetry = Date.now() + OFFLINE_POLL_MS;
      void refresh();
    };
  } catch {
    socketRetry = Date.now() + OFFLINE_POLL_MS;
  }
}

async function refresh() {
  if (syncing) {
    pendingRefresh = true;
    return;
  }
  const { server, player } = config;
  if (!server || !player) {
    status("Entre na sua conta para acompanhar as partidas");
    return;
  }
  syncing = true;
  lastSync = Date.now();
  const generation = epoch;
  const invitations = config.alerts.invitation
    ? api<Invitation[]>(server, "/invitations", player.token).catch(() => null)
    : Promise.resolve(null);
  try {
    const list = await api<Turn[]>(server, "/companion/turns", player.token);
    if (generation !== epoch) return;
    const received = performance.now();
    watched = new Set(list.map((game) => game.id));
    playerTurns = list.map((game) => ({ ...game, received }));
    playerSynced = true;
    alertTurns();
    if (!bots) status(socket?.readyState === WebSocket.OPEN ? "Aguardando turnos · conectado" : "Aguardando turnos · consulta periódica");
  } catch {
    if (generation === epoch) status("Falha ao atualizar as partidas");
  } finally {
    const received = await invitations;
    if (generation === epoch && Array.isArray(received)) alertInvitations(received);
    syncing = false;
    if (pendingRefresh) {
      pendingRefresh = false;
      void refresh();
    }
  }
}

window.settingsChanged = () => {
  epoch++;
  config = settings();
  playerTurns = [];
  playerSynced = false;
  watched.clear();
  invitedGames.clear();
  bots?.close();
  bots = undefined;
  const previous = socket;
  socket = null;
  previous?.close();
  socketRetry = 0;
  scopeReminders();
  if (!config.alerts.invitation) alertInvitations([]);
  connect();
  void refresh();
};

window.monitorTick = () => {
  if (bots && playerSynced) status((playing ? "Bot jogando" : "Serviço de bots conectado") +
    (running ? " · antecipações em curso " + running : ""));
  connect();
  alertTurns();
  const every = socket?.readyState === WebSocket.OPEN ? ACTIVE_POLL_MS : OFFLINE_POLL_MS;
  if (Date.now() - lastSync >= every) void refresh();
};

scopeReminders();
if (!config.alerts.invitation) alertInvitations([]);
connect();
void refresh();
