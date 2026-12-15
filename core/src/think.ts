import { BotMemory, chooseBotMove, type BotOptions, type BotLevel, type BotStyle, type BotPosition } from "./bots";

export interface ThinkRequest {
  position: BotPosition;
  level: BotLevel;
  style?: BotStyle;
  maxMs: number;
  maxNodes?: number;
  paceMs: number;
  timed?: boolean;
  memoryKey?: string;
  forecast?: ReturnType<BotMemory["snapshot"]>;
}

const memories = new Map<string, BotMemory>();

export function think(data: ThinkRequest, queenValue?: BotOptions["queenValue"]) {
  let memory: BotMemory | undefined;
  if (data.memoryKey) {
    memory = memories.get(data.memoryKey) ?? new BotMemory();
    if (data.forecast) memory.absorb(data.forecast);
    memories.delete(data.memoryKey);
    memories.set(data.memoryKey, memory);
    if (memories.size > 4) memories.delete(memories.keys().next().value!);
  }
  return chooseBotMove(data.position, data.level, {
    style: data.style, maxMs: data.maxMs, maxNodes: data.maxNodes, timed: data.timed, memory, queenValue,
  });
}
