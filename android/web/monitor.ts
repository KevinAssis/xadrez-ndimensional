import { displayMs } from "../../core/src/time";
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
interface TimedTurn extends Turn { received: number }
interface Reminder { turn: string; lastAlert: number; low: boolean }
interface ReminderState {
  scope: string;
  daily: string;
  games: Record<string, Reminder>;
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
  if (!config.player || !playerSynced || !Android.canNotify()) return;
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
    if (!seen.low && config.alerts.low > 0 && game.time.control.kind !== "none") {
      const serverNow = game.serverNow + performance.now() - game.received;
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

function connect() {
  if (!config.server || !config.player || socket || Date.now() < socketRetry) return;
  try {
    const ws = new WebSocket(config.server.replace(/^http/, "ws") + "/api/ws");
    socket = ws;
    ws.onopen = () => { if (socket === ws) void refresh(); };
    ws.onmessage = ({ data }) => {
      if (socket !== ws) return;
      try {
        const event = JSON.parse(String(data));
        if (event.type === "games" || (event.type === "game" && watched.has(event.id))) void refresh();
      } catch { /* Eventos desconhecidos podem ser ignorados. */ }
    };
    ws.onclose = () => {
      if (socket !== ws) return;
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
  try {
    const list = await api<Turn[]>(server, "/companion/turns", player.token);
    if (generation !== epoch) return;
    const received = performance.now();
    watched = new Set(list.map((game) => game.id));
    playerTurns = list.map((game) => ({ ...game, received }));
    playerSynced = true;
    alertTurns();
    status(socket?.readyState === WebSocket.OPEN ? "Aguardando turnos · conectado" : "Aguardando turnos · consulta periódica");
  } catch {
    if (generation === epoch) status("Falha ao atualizar as partidas");
  } finally {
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
  const previous = socket;
  socket = null;
  previous?.close();
  socketRetry = 0;
  scopeReminders();
  connect();
  void refresh();
};

window.monitorTick = () => {
  connect();
  alertTurns();
  const every = socket?.readyState === WebSocket.OPEN ? ACTIVE_POLL_MS : OFFLINE_POLL_MS;
  if (Date.now() - lastSync >= every) void refresh();
};

scopeReminders();
connect();
void refresh();
