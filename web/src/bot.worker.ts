import { think, type ThinkRequest } from "@core/think";

self.onmessage = ({ data }: MessageEvent<ThinkRequest>) => {
  const started = performance.now();
  const decision = think(data);
  setTimeout(() => self.postMessage(decision), Math.max(0, data.paceMs - (performance.now() - started)));
};
