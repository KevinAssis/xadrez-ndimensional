import type { Server as HttpServer } from "node:http";
import { WebSocketServer, type WebSocket } from "ws";

/**
 * Camada de atualizações em tempo real (WebSocket).
 *
 * O front mantém UMA conexão aberta em `/api/ws` enquanto a página está na
 * tela. A cada mutação (jogada, chat, listas) o servidor emite um evento e o
 * front refaz o `GET` correspondente — assim a tela atualiza quase na hora,
 * sem esperar o intervalo de polling.
 *
 * O protocolo é leve e deliberadamente independente dos payloads: o evento
 * só diz "algo mudou" (qual jogo), e o cliente busca o dado completo via
 * `GET` — mesma fonte de verdade da API HTTP (sem duplicar serialização).
 *
 * Tipos de evento:
 * - `games` / `templates`: a LISTA mudou (jogo/template criado ou excluído).
 * - `game` + `id`: o jogo mudou (jogada, promoção, cor, tempo, resultado…).
 * - `chat` + `id`: o chat/bans do jogo mudaram (não mexe lastUpdatedAt).
 * - `invitations`: há um convite novo. A lista autenticada informa o destinatário.
 */

export type WsEvent =
  | { type: "games"; refreshOpenGame?: boolean }
  | { type: "templates" }
  | { type: "accounts" }
  | { type: "invitations" }
  | { type: "chat"; id: string }
  | { type: "game"; id: string };

const clients = new Set<WebSocket>();

/**
 * Sobe a camada WebSocket no mesmo servidor HTTP (path `/api/ws`).
 * Chamado uma única vez na inicialização do servidor.
 */
export function attachWs(server: HttpServer, bots: {
  message(socket: WebSocket, raw: string): void;
  disconnect(socket: WebSocket): void;
}): void {
  const wss = new WebSocketServer({ server, path: "/api/ws", maxPayload: 4096 });
  wss.on("connection", (ws) => {
    clients.add(ws);
    try {
      ws.send(JSON.stringify({ type: "welcome" }));
    } catch {
      // conexão morreu no meio do handshake — o 'close' limpa da set.
    }
    ws.on("message", (message, binary) => { if (!binary) bots.message(ws, message.toString()); });
    const disconnect = () => { clients.delete(ws); bots.disconnect(ws); };
    ws.on("close", disconnect);
    ws.on("error", disconnect);
  });
}

/** Envia um evento para todos os clientes conectados (best-effort). */
export function notify(event: WsEvent): void {
  if (clients.size === 0) return;
  const msg = JSON.stringify(event);
  for (const ws of clients) {
    if (ws.readyState !== ws.OPEN) continue;
    try {
      ws.send(msg);
    } catch {
      // cliente morto — a remoção acontece no 'close'/'error'.
    }
  }
}

/** Conexões abertas no momento (diagnóstico). */
export function connectionCount(): number {
  return clients.size;
}
