import { Worker, isMainThread, parentPort, workerData } from "node:worker_threads";
import { availableParallelism } from "node:os";
import { parseArgs } from "node:util";
import { createInterface } from "node:readline";
import { BotService, type ThinkWorker } from "../core/src/bot-service";
import { forecast, type Launch } from "../core/src/ponder";
import { loadQueenValue } from "./valor-4d";
import { think } from "../core/src/think";
import { nativeStockfishWorker } from "./stockfish-worker";
import type { HostedGame } from "../core/src/continuous";

// O pacote inclui o motor. No Termux só precisa deste arquivo e do Node.
if (!isMainThread) {
  const estimate = workerData?.model ? loadQueenValue(workerData.model) : undefined;
  parentPort!.on("message", ({ task, request }) => {
    if (task === "forecast") return parentPort!.postMessage(forecast(request));
    const start = Date.now();
    const decision = think(request, estimate);
    setTimeout(() => parentPort!.postMessage(decision), Math.max(0, request.paceMs - (Date.now()-start)));
  });
} else {
  await main();
}

function spawn(model?: string) {
  return new Worker(new URL(import.meta.url), { env: {}, workerData: { model } });
}
function worker(model?: string): ThinkWorker {
  const child = spawn(model);
  return {
    run(request, done, fail) {
      child.removeAllListeners("error");
      child.once("error", fail);
      child.once("message", done);
      child.postMessage({ task: "think", request });
    },
    stop: () => void child.terminate(),
  };
}
const launch: Launch = (request, receive) => {
  const child = spawn();
  child.once("message", receive);
  child.once("error", () => receive());
  child.postMessage({ task: "forecast", request });
  return () => void child.terminate();
};

async function main() {
  const { values } = parseArgs({ options: {
    modelo: { type: "string" }, url: { type: "string" }, threads: { type: "string" }, continuo: { type: "boolean" },
    termux: { type: "boolean" }, reservas: { type: "boolean" }, stockfish: { type: "string" }, ajuda: { type: "boolean" },
  } });
  if (values.ajuda) {
    console.log("npm run bot:servico -- --url URL [--continuo] [--threads 4] [--termux] [--reservas] [--modelo valor.json]");
    console.log("--reservas oferece o PC também a partidas organizadas pela conta ou administradas por ela.");
    console.log("--stockfish CAMINHO habilita o motor clássico com um executável UCI instalado.");
    console.log("Use XADREZ_BOT_TOKEN ou XADREZ_BOT_USER e XADREZ_BOT_PASSWORD.");
    return;
  }
  if (values.modelo) loadQueenValue(values.modelo);
  const device = values.termux || process.platform === "android" ? "termux" : "pc";
  const threads = Number(values.threads ?? (device === "termux" ? 2 : Math.max(1, Math.min(32, availableParallelism()-1))));
  if (!Number.isInteger(threads) || threads < 1 || threads > 32 || !values.url)
    throw Error("Informe --url e um limite de 1 a 32 processos.");
  const base = new URL(values.url);
  if (!["http:", "https:"].includes(base.protocol) || base.username || base.password)
    throw Error("Use uma URL HTTP ou HTTPS sem credenciais.");
  let token = process.env.XADREZ_BOT_TOKEN;
  async function api<T>(path: string, body?: object): Promise<T> {
    const response = await fetch(new URL("/api" + path, base), {
      method: body ? "POST" : "GET", redirect: "error", signal: AbortSignal.timeout(10000),
      headers: { "content-type": "application/json", ...(token && { authorization: "Bearer " + token }) },
      body: body && JSON.stringify(body),
    });
    if (!response.ok) throw Error("Servidor respondeu HTTP " + response.status);
    return await response.json() as T;
  }
  const name = process.env.XADREZ_BOT_USER, password = process.env.XADREZ_BOT_PASSWORD;
  if (!token && (!name || !password)) throw Error("Defina as credenciais conforme --ajuda.");
  const user = await api<{ id: string; name: string; token?: string }>(token ? "/users/me" : "/auth/login",
    token ? undefined : { name, password });
  token = user.token ?? token;
  let enabled = true, continuous = !!values.continuo, stopped = false;
  let service: BotService | undefined;
  let socket: WebSocket;
  let retry: ReturnType<typeof setTimeout> | undefined;
  let stats = "Aguardando";
  function send(data: object) {
    if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify(data));
  }
  function configure() {
    service?.close();
    service = undefined;
    send({ type: "bot-ready", visible: true, device, token, enabled, threads, continuous,
      reserveTasks: true, stockfish: !!values.stockfish, shareReserves: device === "pc" && !!values.reservas });
    if (enabled) service = new BotService({ owner: user.id, threads, memory: true, mode: continuous ? "continuous" : "off" }, {
      api: (path, body) => api<HostedGame>(path, body),
      worker: (level, reserve) => level === "stockfish" && values.stockfish
        ? nativeStockfishWorker(values.stockfish) : worker(reserve ? undefined : values.modelo), launch,
      fail: id => send({ type: "bot-failed", id }),
      current: task => { if (task) console.log("Jogando", task.gameId, "vaga", task.player); },
      stats: s => { stats = `${s.running} em cálculo · ${s.completed} análises · ${s.hits} acertos`; },
    });
    console.log(user.name, device, enabled ? (continuous ? "contínuo" : "apenas na vez") : "pausado", "CPU ×", threads);
  }
  function connect() {
    const url = new URL("/api/ws", base);
    url.protocol = base.protocol === "https:" ? "wss:" : "ws:";
    socket = new WebSocket(url);
    socket.onopen = configure;
    socket.onmessage = event => {
      const message = JSON.parse(String(event.data));
      if (message.type === "bot-fleet") service?.watch(message);
      if (message.type === "bot-task") {
        if (service) void service.run(message);
        else send({ type: "bot-failed", id: message.id });
      }
      if (message.type === "bot-cancel") service?.cancel(message.id);
    };
    socket.onclose = () => {
      service?.close();
      service = undefined;
      if (!stopped) retry = setTimeout(connect, 5000);
    };
  }
  const input = process.stdin.isTTY ? createInterface({ input: process.stdin, output: process.stdout }) : undefined;
  function stop() {
    stopped = true;
    clearTimeout(retry);
    service?.close();
    socket.close();
    input?.close();
  }
  if (input) console.log("Comandos disponíveis — pausar, iniciar, continuo, turno, estado, sair");
  input?.on("line", line => {
    switch (line.trim()) {
      case "pausar": enabled = false; break;
      case "iniciar": enabled = true; break;
      case "continuo": continuous = true; break;
      case "turno": continuous = false; break;
      case "sair": return stop();
      default: return console.log(enabled ? (continuous ? stats : "Apenas na vez") : "Pausado");
    }
    if (socket.readyState === WebSocket.OPEN) configure();
  });
  input?.on("SIGINT", stop);
  process.once("SIGINT", stop);
  process.once("SIGTERM", stop);
  connect();
}
