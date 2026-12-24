import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { stockfishWorker } from "../core/src/stockfish-worker";

export function nativeStockfishWorker(executable: string) {
  return stockfishWorker((line, failed) => {
    const child = spawn(executable, [], { stdio: ["pipe", "pipe", "ignore"] });
    const output = createInterface({ input: child.stdout });
    output.on("line", reply => line(reply.trim()));
    child.on("error", failed);
    child.stdin.on("error", failed);
    child.on("exit", failed);
    return {
      send: command => child.stdin.write(command + "\n"),
      stop: () => { output.close(); child.kill(); },
    };
  });
}
