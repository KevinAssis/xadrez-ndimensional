import { loadQueenValue } from "./valor-4d";
import { pcPonder } from "./ponder";
import { parseArgs } from "node:util";
import { setTimeout as delay } from "node:timers/promises";
import { botHistoryLength, BotMemory, BOT_LEVELS, botMoveBody, botPaceMs, botTimeBudget, chooseBotMove, parseBotLevel, isBotStyle, hasDeepSearch, type BotPosition } from "../core/src/bots";
import type { TimeState } from "../core/src/types";

const { values } = parseArgs({ options: {
  modelo: { type: "string" },
  estilo: { type: "string" },
  memoria: { type: "boolean" },
  "antecipar-ms": { type: "string" },
  threads: { type: "string" },
  url: { type: "string" },
  jogo: { type: "string" },
  nivel: { type: "string", default: "tatico" },
  vaga: { type: "string" },
  "tempo-seg": { type: "string" },
  ajuda: { type: "boolean" },
} });
if (values.ajuda) {
  console.log("npm run bot -- --url URL --jogo ID [--nivel 1..5] [--estilo equilibrado|agressivo|defensivo|posicional|cooperativo] [--memoria] [--modelo valor.json] [--antecipar-ms 2500 --threads 2] [--vaga 0] [--tempo-seg 10]");
  console.log("Defina XADREZ_BOT_TOKEN ou XADREZ_BOT_USER e XADREZ_BOT_PASSWORD.");
  process.exit(0);
}
const seconds = values["tempo-seg"] === undefined ? undefined : Number(values["tempo-seg"]);
const requestedSlot = values.vaga === undefined ? undefined : Number(values.vaga);
const requestedLevel = parseBotLevel(Number(values.nivel)) ?? parseBotLevel(values.nivel);
if (!values.url || !values.jogo || !requestedLevel ||
    (seconds !== undefined && (!Number.isFinite(seconds) || seconds < 0.1 || seconds > 300)) ||
    (requestedSlot !== undefined && (!Number.isInteger(requestedSlot) || requestedSlot < 0 || requestedSlot > 23))) {
  throw new Error("Informe --url, --jogo e parâmetros válidos. Consulte --ajuda.");
}

const level = requestedLevel;
if (level === "stockfish") {
  throw new Error("Para Stockfish, adicione o bot na partida e use o navegador ou bot:servico --stockfish CAMINHO.");
}
if (values.modelo && level !== "mestre") throw Error("A rede de finais 4D exige nível 5.");
const queenValue = values.modelo ? loadQueenValue(values.modelo) : undefined;
const style = isBotStyle(values.estilo) ? values.estilo : undefined;
if (values.estilo !== undefined && (!hasDeepSearch(level) || !style)) {
  throw Error("Informe um estilo válido para os níveis 4 e 5.");
}
const ponderMs = Number(values["antecipar-ms"] ?? 0);
const threads = Number(values.threads ?? 1);
if (!Number.isInteger(threads) || threads < 1 || threads > 8 ||
    !Number.isInteger(ponderMs) || (values["antecipar-ms"] !== undefined && (ponderMs < 100 || ponderMs > 60000)) ||
    (values.threads !== undefined && !ponderMs) || ((values.memoria || ponderMs) && !hasDeepSearch(level))) {
  throw Error("Níveis 4 e 5 aceitam --memoria ou --antecipar-ms 100..60000 com --threads 1..8.");
}
const ponder = ponderMs ? pcPonder(threads, ponderMs) : undefined;
const memory = values.memoria || ponder ? new BotMemory() : undefined;
const server = new URL(values.url);
if (server.protocol !== "https:" && server.protocol !== "http:") throw new Error("Use uma URL HTTP ou HTTPS.");
const path = "/games/" + encodeURIComponent(values.jogo);
let token = process.env.XADREZ_BOT_TOKEN;

interface OnlineGame extends BotPosition {
  id: string;
  name: string;
  status: "pre" | "active" | "finished";
  players: { id: number; userId: string | null; registered: boolean; guest: boolean }[];
  time: TimeState & { serverNow?: number };
}

class HttpError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

async function request<T>(path: string, body?: object): Promise<T> {
  const headers: Record<string, string> = {};
  if (token) headers.authorization = "Bearer " + token;
  if (body) headers["content-type"] = "application/json";
  const response = await fetch(new URL("/api" + path, server), {
    method: body ? "POST" : "GET",
    headers,
    body: body && JSON.stringify(body),
    redirect: "error",
    signal: AbortSignal.timeout(10000),
  });
  const data = await response.json().catch(() => null);
  if (!response.ok) {
    const message = data && typeof data === "object" && "error" in data ? data.error : null;
    throw new HttpError(typeof message === "string" ? message : "HTTP " + response.status, response.status);
  }
  return data as T;
}

const credentials = { name: process.env.XADREZ_BOT_USER, password: process.env.XADREZ_BOT_PASSWORD };
if (!token && (!credentials.name || !credentials.password)) {
  throw new Error("Defina XADREZ_BOT_TOKEN ou XADREZ_BOT_USER e XADREZ_BOT_PASSWORD.");
}
const user = token ? await request<{ id: string; name: string; token?: string }>("/users/me") :
  await request<{ id: string; name: string; token: string }>("/auth/login", credentials);
token = user.token ?? token;
let game = await request<OnlineGame>(path);
const slot = requestedSlot ?? game.players.find((p) => p.userId === user.id && !p.guest)?.id;
if (slot === undefined || !game.players[slot]) throw new Error("Inscreva a conta na partida ou informe --vaga antes do início.");
if (game.status === "pre" && !game.players[slot].registered) {
  game = await request<OnlineGame>(path + "/register", { slot });
}
if (game.players[slot].userId !== user.id) throw new Error("A vaga escolhida precisa pertencer à conta do bot.");
console.log(`${BOT_LEVELS[level].label} · ${game.name} · vaga ${slot} · ${user.name}`);

const wsUrl = new URL("/api/ws", server);
wsUrl.protocol = server.protocol === "https:" ? "wss:" : "ws:";
let socket: WebSocket | undefined;
let timer: ReturnType<typeof setTimeout> | undefined;
let running = false;
let pending = false;
let stopped = false;

function stop() {
  stopped = true;
  ponder?.clear();
  clearTimeout(timer);
  socket?.close();
}
function schedule(delay: number) {
  if (stopped) return;
  clearTimeout(timer);
  timer = setTimeout(() => void refresh(), delay);
}
function connect() {
  socket = new WebSocket(wsUrl);
  socket.addEventListener("message", ({ data }) => {
    try {
      const event = JSON.parse(String(data));
      if (event.type === "welcome" || (event.type === "game" && event.id === game.id)) void refresh();
    } catch {
      // O servidor também pode enviar mensagens que este cliente desconhece.
    }
  });
  socket.addEventListener("close", () => schedule(5000));
}

async function refresh() {
  if (stopped) return;
  if (running) {
    pending = true;
    return;
  }
  running = true;
  const started = Date.now();
  try {
    if (!socket || socket.readyState === WebSocket.CLOSED) connect();
    game = await request<OnlineGame>(path);
    if (stopped) return;
    if (game.status === "finished") {
      console.log("Partida encerrada.", game.result);
      stop();
      return;
    }
    if (game.players[slot!].userId !== user.id) {
      console.error("A conta perdeu a vaga.");
      stop();
      return;
    }
    if (game.status !== "active" || game.time.flagged[slot!] || game.eliminated.includes(slot!)) {
      ponder?.clear();
      return;
    }
    if (game.board.currentPlayer !== slot) {
      if (ponder && !game.board.duckChess) {
        // Transfira apenas dados públicos necessários ao motor.
        const position: BotPosition = {
          board: game.board, rules: game.rules, scores: game.scores, eliminated: game.eliminated,
          lastMover: game.lastMover, result: game.result, time: { flagged: game.time.flagged },
          history: game.history.slice(-botHistoryLength(game.players.length)),
        };
        ponder.start({ position, player: slot!, level, style, timed: level === "mestre" || seconds !== undefined });
      }
      return;
    }
    if (ponder && memory) {
      const match = ponder.consume(game);
      if (match) {
        memory.absorb(match.memory);
        console.log(`Previsão confirmada após ${match.turns} lance(s).`);
      }
    }
    const { move, depth, nodes, reused } = chooseBotMove(game, level, {
      maxMs: Math.max(1, botTimeBudget(game.time, slot, level, seconds === undefined ? undefined : seconds * 1000) -
        (Date.now() - started)),
      memory, style, queenValue, timed: seconds !== undefined,
    });
    if (!move) {
      console.log("A posição está sem lances legais.");
      stop();
      return;
    }
    if (reused) console.log(`Memória · ${reused.scores} avaliações e ${reused.hints} recomendações reutilizadas`);
    const wait = botPaceMs(game.time, slot) - (Date.now() - started);
    if (wait > 0) await delay(wait);
    if (stopped) return;
    await request(path + "/move", botMoveBody(move, game.history.length, slot));
    if (ponder) pending = true;
    console.log(`#${game.history.length + 1} ${move.from.join(",")} → ${move.to.join(",")} · profundidade ${depth} · ${nodes} nós`);
  } catch (error) {
    if (stopped) return;
    const status = error instanceof HttpError ? error.status : 0;
    if (status !== 409) console.error(error instanceof Error ? error.message : error);
    if (status >= 400 && status < 500 && status !== 409) {
      process.exitCode = 1;
      stop();
    }
  } finally {
    running = false;
    schedule(pending ? 0 : socket?.readyState === WebSocket.OPEN ? 30000 : 5000);
    pending = false;
  }
}

process.once("SIGINT", stop);
process.once("SIGTERM", stop);
await refresh();
