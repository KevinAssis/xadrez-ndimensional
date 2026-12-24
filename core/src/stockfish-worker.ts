import type { ThinkWorker } from "./bot-service";
import type { BotDecision } from "./bots";
import { stockfishMove, stockfishPosition } from "./stockfish";
import type { ThinkRequest } from "./think";

// O adaptador roda tanto no navegador quanto em processos Node.
declare function setTimeout(callback: () => void, ms: number): unknown;
declare function clearTimeout(timer: unknown): void;

interface Transport {
  send(command: string): void;
  stop(): void;
}

export function stockfishWorker(open: (line: (reply: string) => void, failed: () => void) => Transport): ThinkWorker {
  let transport: Transport | undefined;
  let pending: { request: ThinkRequest; done: (decision: BotDecision) => void; fail: () => void; started: number } | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let initialized = false;
  let generation = 0;
  let depth = 0;
  let nodes = 0;

  function stop() {
    generation++;
    if (timer !== undefined) clearTimeout(timer);
    pending = undefined;
    initialized = false;
    transport?.stop();
    transport = undefined;
  }

  function failed() {
    const fail = pending?.fail;
    stop();
    fail?.();
  }

  function prepare() {
    const job = pending!;
    transport!.send("ucinewgame");
    transport!.send(stockfishPosition(job.request.position.history));
    transport!.send("isready");
  }

  function receive(line: string) {
    const job = pending;
    if (!job) return;
    try {
      if (line === "uciok" && !initialized) {
        initialized = true;
        transport!.send("setoption name Threads value 1");
        transport!.send("setoption name Hash value 16");
        prepare();
      } else if (line === "readyok") {
        clearTimeout(timer);
        const budget = Math.max(1, Math.floor(job.request.maxMs - (Date.now() - job.started)));
        timer = setTimeout(failed, budget + 3000);
        transport!.send("go movetime " + budget);
      } else if (line.startsWith("info ")) {
        depth = Number(/\bdepth (\d+)/.exec(line)?.[1] ?? depth);
        nodes = Number(/\bnodes (\d+)/.exec(line)?.[1] ?? nodes);
      } else if (line.startsWith("bestmove ")) {
        clearTimeout(timer);
        const decision = { move: stockfishMove(line), depth, nodes };
        timer = setTimeout(() => {
          pending = undefined;
          job.done(decision);
        }, Math.max(0, job.request.paceMs - (Date.now() - job.started)));
      }
    } catch {
      failed();
    }
  }

  return {
    run(request, done, fail) {
      if (pending) return fail();
      pending = { request, done, fail, started: Date.now() };
      depth = 0;
      nodes = 0;
      timer = setTimeout(failed, 22_000);
      try {
        if (!transport) {
          const session = ++generation;
          transport = open(
            line => { if (session === generation) receive(line); },
            () => { if (session === generation) failed(); },
          );
        }
        if (initialized) prepare();
        else transport.send("uci");
      } catch {
        failed();
      }
    },
    stop,
  };
}
