import { Worker } from "node:worker_threads";
import { Ponder } from "../core/src/ponder";

export function pcPonder(threads: number, ms: number) {
  return new Ponder(threads, ms, (workerData, receive) => {
    const worker = new Worker(new URL("./ponder-worker.mjs", import.meta.url), { workerData, env: {} });
    worker.once("message", receive);
    worker.once("error", error => {
      console.error("Antecipação interrompida", error instanceof Error ? error.message : error);
      receive();
    });
    return () => void worker.terminate();
  });
}
