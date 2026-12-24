/// <reference lib="webworker" />
import { chooseBotMove, type BotLevel, type BotOptions, type BotPosition } from "../core/src/bots";

self.onmessage = ({ data }: MessageEvent<{
  position: BotPosition;
  level: BotLevel;
  options: BotOptions;
  seed: number;
}>) => {
  const started = performance.now();
  let { seed } = data;
  const random = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 2 ** 32;
  };
  const decision = chooseBotMove(data.position, data.level, { ...data.options, random });
  self.postMessage({ decision, ms: performance.now() - started });
};
