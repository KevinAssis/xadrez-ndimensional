import { BotMemory, chooseBotMove, type BotLevel, type BotStyle, type BotPosition } from "@core/bots";

interface Request {
  position: BotPosition;
  level: BotLevel;
  style?: BotStyle;
  maxMs: number;
  maxNodes?: number;
  paceMs: number;
  timed?: boolean;
  memoryKey?: string;
}

const memories = new Map<string, BotMemory>();

self.onmessage = ({ data }: MessageEvent<Request>) => {
  const started = performance.now();
  let memory: BotMemory | undefined;
  if (data.memoryKey) {
    memory = memories.get(data.memoryKey) ?? new BotMemory();
    memories.delete(data.memoryKey);
    memories.set(data.memoryKey, memory);
    if (memories.size > 4) memories.delete(memories.keys().next().value!);
  }
  const decision = chooseBotMove(data.position, data.level, {
    style: data.style, maxMs: data.maxMs, maxNodes: data.maxNodes, timed: data.timed, memory,
  });
  setTimeout(() => self.postMessage(decision), Math.max(0, data.paceMs - (performance.now() - started)));
};
