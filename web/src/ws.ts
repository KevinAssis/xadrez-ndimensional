import { apiOrigin, stockfishRuntime } from "./android";
import type { Fleet } from "@core/continuous";
/**
 * Cliente WebSocket — mantém a conexão com o servidor aberta enquanto a
 * página estiver na tela e entrega os eventos de atualização em tempo real
 * ("agora algo mudou"). O front refaz o `GET` correspondente a cada evento,
 * mantendo a mesma fonte de verdade da API HTTP.
 *
 * Reconexão automática com backoff (1s → 15s). Se a conexão cair, o app
 * volta a usar o polling periódico (intervalo configurado, ver poll.ts).
 */

import type { BotTask } from "@core/bots";

export type WsStatus = "connecting" | "live" | "offline";

export type WsMessage =
  | Fleet
  | BotTask
  | { type: "bot-cancel"; id: string }
  | { type: "welcome" }
  | { type: "games"; refreshOpenGame?: boolean }
  | { type: "templates" }
  | { type: "accounts" }
  | { type: "invitations" }
  | { type: "chat"; id: string }
  | { type: "game"; id: string };

export function wsUrl(): string {
  if (apiOrigin) return apiOrigin.replace(/^http/, "ws") + "/api/ws";
  const proto = window.location.protocol === "https:" ? "wss:" : "ws:";
  return `${proto}//${window.location.host}/api/ws`;
}

type MessageListener = (m: WsMessage) => void;
type StatusListener = (s: WsStatus) => void;

let socket: WebSocket | null = null;
let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
let retryDelayMs = 1000;
let opened = false;
let currentStatus: WsStatus = "offline";
const messageListeners = new Set<MessageListener>();
const statusListeners = new Set<StatusListener>();

function setStatus(s: WsStatus): void {
  if (s === currentStatus) return;
  currentStatus = s;
  for (const h of statusListeners) {
    try { h(s); } catch { /* listener quebrado não derruba o módulo */ }
  }
}

/** Inscreve um callback de status ("connecting" | "live" | "offline"). */
export function onWsStatus(h: StatusListener): () => void {
  statusListeners.add(h);
  h(currentStatus);
  return () => statusListeners.delete(h);
}

/** Inscreve um callback de mensagem. */
export function onWsMessage(h: MessageListener): () => void {
  messageListeners.add(h);
  return () => messageListeners.delete(h);
}

/** Abre a conexão (idempotente). Chamado no mount da página. */
export function openWs(): void {
  if (opened) return;
  opened = true;
  connect();
}

/** Fecha a conexão e para a reconexão. Chamado no unmount da página. */
export function closeWs(): void {
  opened = false;
  if (reconnectTimer !== null) {
    clearTimeout(reconnectTimer);
    reconnectTimer = null;
  }
  const s = socket;
  socket = null;
  if (s) {
    s.onopen = null;
    s.onclose = null;
    s.onerror = null;
    s.onmessage = null;
    try { s.close(); } catch { /* socket já morto */ }
  }
  setStatus("offline");
}

let botToken = "";
let botVisible = true;

let botOptions = { enabled: true, threads: 1, continuous: false };

export function preferDevice(id: string | null) {
  if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify({ type: "bot-prefer", id }));
}

export function setBotBrowser(token: string, visible: boolean, options: typeof botOptions): void {
  botOptions = options;
  botToken = token;
  botVisible = visible;
  announceBotBrowser();
}

export function rejectBotTask(id: string): void {
  if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify({ type: "bot-failed", id }));
}

function announceBotBrowser(): void {
  if (socket?.readyState === WebSocket.OPEN) {
    socket.send(JSON.stringify({ type: "bot-ready", token: botToken, visible: botVisible, reserveTasks: true,
      stockfish: stockfishRuntime, ...botOptions }));
  }
}

function connect(): void {
  setStatus("connecting");
  let ws: WebSocket;
  try {
    ws = new WebSocket(wsUrl());
  } catch {
    scheduleReconnect();
    return;
  }
  socket = ws;
  ws.onopen = () => {
    retryDelayMs = 1000;
    if (socket === ws) {
      setStatus("live");
      announceBotBrowser();
    }
  };
  ws.onmessage = (e: MessageEvent) => {
    try {
      const m = JSON.parse(String(e.data)) as WsMessage;
      if (typeof m !== "object" || m === null || typeof (m as { type?: unknown }).type !== "string") return;
      for (const h of messageListeners) {
        try { h(m); } catch { /* listener quebrado não derruba o módulo */ }
      }
    } catch {
      // mensagem malformada — ignora
    }
  };
  ws.onerror = () => {
    // O 'close' já dispara a reconexão; nada a fazer aqui.
  };
  ws.onclose = () => {
    if (socket === ws) socket = null;
    if (opened) {
      setStatus("connecting");
      scheduleReconnect();
    } else {
      setStatus("offline");
    }
  };
}

function scheduleReconnect(): void {
  if (!opened || reconnectTimer !== null) return;
  reconnectTimer = setTimeout(() => {
    reconnectTimer = null;
    connect();
  }, retryDelayMs);
  retryDelayMs = Math.min(retryDelayMs * 1.6, 15000);
}
