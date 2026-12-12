import { chooseBotMove, type BotLevel, type BotPosition } from "@core/bots";

self.onmessage = ({ data }: MessageEvent<{ position: BotPosition; level: BotLevel; maxMs: number; maxNodes?: number; paceMs: number; timed?: boolean }>) => {
  const started = performance.now();
  const decision = chooseBotMove(data.position, data.level, { maxMs: data.maxMs, maxNodes: data.maxNodes, timed: data.timed });
  setTimeout(() => self.postMessage(decision), Math.max(0, data.paceMs - (performance.now() - started)));
};
