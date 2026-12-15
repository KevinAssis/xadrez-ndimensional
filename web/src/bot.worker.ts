import { chooseBotMove, type BotLevel, type BotStyle, type BotPosition } from "@core/bots";

self.onmessage = ({ data }: MessageEvent<{ position: BotPosition; level: BotLevel; style?: BotStyle; maxMs: number; maxNodes?: number; paceMs: number; timed?: boolean }>) => {
  const started = performance.now();
  const decision = chooseBotMove(data.position, data.level, { style: data.style, maxMs: data.maxMs, maxNodes: data.maxNodes, timed: data.timed });
  setTimeout(() => self.postMessage(decision), Math.max(0, data.paceMs - (performance.now() - started)));
};
