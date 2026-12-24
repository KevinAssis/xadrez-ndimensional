import { stockfishWorker } from "@core/stockfish-worker";

export function browserStockfishWorker() {
  return stockfishWorker((line, failed) => {
    const worker = new Worker("/stockfish/stockfish-18-lite-single.js");
    worker.onmessage = ({ data }) => {
      for (const reply of String(data).split(/\r?\n/)) line(reply.trim());
    };
    worker.onerror = failed;
    return { send: command => worker.postMessage(command), stop: () => worker.terminate() };
  });
}
