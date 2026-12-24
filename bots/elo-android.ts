import { randomUUID } from "node:crypto";
import type { BotDecision, BotLevel, BotOptions, BotPosition } from "../core/src/bots";

type SearchOptions = Pick<BotOptions, "maxMs" | "maxNodes" | "timed" | "style">;
interface TimedDecision { decision: BotDecision; ms: number }

export class AndroidSearch {
  private id = 0;
  private readonly key = randomUUID();
  private readonly pending = new Map<number, (result: unknown, error?: string) => void>();

  private constructor(private readonly socket: WebSocket) {
    socket.addEventListener("message", ({ data }) => {
      const message = JSON.parse(String(data));
      this.pending.get(message.id)?.(message.result?.result?.value, message.error?.message ??
        message.result?.exceptionDetails?.exception?.description ?? message.result?.exceptionDetails?.text);
    });
    socket.addEventListener("close", () => {
      for (const reject of this.pending.values()) reject(undefined, "WebView desconectada.");
    });
  }

  static async connect(url: string) {
    const response = await fetch(new URL("/json/list", url), { signal: AbortSignal.timeout(10_000) });
    if (!response.ok) throw new Error("A WebView respondeu com HTTP " + response.status);
    const pages = await response.json() as {
      url: string; webSocketDebuggerUrl: string;
    }[];
    const page = pages.find(page => page.url === "file:///android_asset/elo.html");
    if (!page) throw new Error("Abra a bancada Elo na WebView Android.");
    const socket = new WebSocket(page.webSocketDebuggerUrl);
    await new Promise<void>((resolve, reject) => {
      socket.addEventListener("open", () => resolve(), { once: true });
      socket.addEventListener("error", () => reject(new Error("Falha ao conectar à WebView.")), { once: true });
    });
    return new AndroidSearch(socket);
  }

  move(position: BotPosition, level: BotLevel, options: SearchOptions, seed: number): Promise<TimedDecision> {
    const id = ++this.id;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => this.pending.get(id)?.(undefined, "A busca na WebView excedeu o prazo."), 30_000);
      this.pending.set(id, (result, error) => {
        clearTimeout(timer);
        this.pending.delete(id);
        if (error || !result) reject(new Error(error ?? "A WebView não retornou uma decisão."));
        else resolve(result as TimedDecision);
      });
      this.socket.send(JSON.stringify({
        id, method: "Runtime.evaluate", params: {
          expression: "elo(" + JSON.stringify([this.key, { position, level, options, seed }]) + ")",
          awaitPromise: true, returnByValue: true,
        },
      }));
    });
  }

  close() {
    if (this.socket.readyState === WebSocket.OPEN) {
      this.socket.send(JSON.stringify({
        id: ++this.id, method: "Runtime.evaluate",
        params: { expression: "eloClose(" + JSON.stringify(this.key) + ")" },
      }));
    }
    this.socket.close();
  }
}
