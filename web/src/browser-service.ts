import type { ThinkWorker } from "@core/bot-service";
import type { BotLevel } from "@core/bots";
import type { Launch } from "@core/ponder";
import { browserStockfishWorker } from "./stockfish-worker";

export function browserWorker(level: BotLevel): ThinkWorker {
  if (level === "stockfish") return browserStockfishWorker();
  const worker = new Worker(new URL("./bot.worker.ts", import.meta.url), { type: "module" });
  return {
    run(request, done, fail) {
      worker.onerror = fail;
      worker.onmessage = ({ data }) => done(data);
      worker.postMessage(request);
    },
    stop: () => worker.terminate(),
  };
}

export const launchForecast: Launch = (request, receive) => {
  const worker = new Worker(new URL("./ponder.worker.ts", import.meta.url), { type: "module" });
  worker.onmessage = ({ data }) => receive(data);
  worker.onerror = () => receive();
  worker.postMessage(request);
  return () => worker.terminate();
};
