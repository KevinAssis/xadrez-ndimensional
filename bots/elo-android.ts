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
    const session = new AndroidSearch(socket);
    const deadline = Date.now() + 15_000;
    try {
      while (Date.now() < deadline) {
        if (await session.evaluate<boolean>("typeof window.elo === 'function'", 3000)) return session;
        await new Promise(resolve => setTimeout(resolve, 250));
      }
      throw new Error("A bancada Elo ainda não carregou na WebView.");
    } catch (error) {
      session.close();
      throw error;
    }
  }

  private evaluate<T>(expression: string, timeout: number): Promise<T> {
    const id = ++this.id;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => this.pending.get(id)?.(undefined, "A WebView excedeu o prazo de resposta."), timeout);
      this.pending.set(id, (result, error) => {
        clearTimeout(timer);
        this.pending.delete(id);
        if (error || result == null) reject(new Error(error ?? "A WebView não retornou um resultado."));
        else resolve(result as T);
      });
      this.socket.send(JSON.stringify({
        id, method: "Runtime.evaluate", params: { expression, awaitPromise: true, returnByValue: true },
      }));
    });
  }

  move(position: BotPosition, level: BotLevel, options: SearchOptions, seed: number): Promise<TimedDecision> {
    const timeout = Math.max(30_000, (options.maxMs ?? 0) + 15_000);
    return this.evaluate("elo(" + JSON.stringify([this.key, { position, level, options, seed }]) + ")", timeout);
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
