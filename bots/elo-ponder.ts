import { Worker, MessageChannel, receiveMessageOnPort, isMainThread, workerData, type MessagePort } from "node:worker_threads";
import { BotMemory, type BotPosition } from "../core/src/bots";
import { forecast, forecastKey, type Forecast, type ForecastRequest } from "../core/src/ponder";

interface Job {
  position: BotPosition;
  port: MessagePort;
  profile: Pick<ForecastRequest, "level" | "style" | "maxNodes" | "timed">;
  player: number;
  deadline: number;
}

if (!isMainThread && (workerData as Job | undefined)?.deadline !== undefined) {
  const { position, profile, player, deadline, port } = workerData as Job;
  const ready = new Map<number, Forecast>();
  let rank = 0;
  for (let round = 0; Date.now() + 250 < deadline; round++) {
    const request: ForecastRequest = {
      ...profile, position, player, rank,
      ms: Math.min(deadline - Date.now() - 150, 20_000, 1200 + 350 * round),
      previous: ready.get(rank),
    };
    const result = forecast(request);
    if (result) {
      ready.set(rank, result);
      port.postMessage(result);
    }
    rank = (rank + 1) % Math.max(1, Math.min(4, ready.get(0)?.widths[0] ?? 1));
  }
}

export function startAnticipation(position: BotPosition, profile: Job["profile"] & { maxMs?: number }) {
  const { port1, port2 } = new MessageChannel();
  const worker = new Worker(new URL(import.meta.url), {
    workerData: { position, profile, player: 1 - position.board.currentPlayer,
      deadline: Date.now() + (profile.maxMs ?? 0), port: port2 } satisfies Job,
    transferList: [port2],
  });
  worker.on("error", error => {
    throw new Error("Falha na busca antecipada", { cause: error });
  });
  return {
    take(actual: BotPosition) {
      const key = forecastKey(actual);
      let result: Forecast | undefined;
      // A busca oficial é síncrona. Leia os resultados já disponíveis no
      // instante do lance, mesmo que o loop de eventos ainda esteja ocupado.
      for (let pending = receiveMessageOnPort(port1); pending; pending = receiveMessageOnPort(port1)) {
        const candidate = pending.message as Forecast;
        if (candidate.key === key) result = candidate;
      }
      if (!result) return;
      const memory = new BotMemory();
      memory.absorb(result.memory);
      return memory;
    },
    close() { port1.close(); void worker.terminate(); },
  };
}
