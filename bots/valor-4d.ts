import { readFileSync } from "node:fs";
import type { Position } from "../core/src/types";

const scale = [80, 80, 80, 12, 6, 80, 3, 1];

// Mantenha a associação entre os eixos, mesmo após reflexão e permutação.
export function queenFeatures(k: Position, q: Position, d: Position, stats?: number[]) {
  const delta = (a: Position, b: Position) => a.map((x, i) => Math.abs(x - b[i]));
  const edge = (a: Position) => a.map(x => Math.min(x, 7-x));
  const axes = [delta(k,d), delta(q,d), delta(k,q), edge(d), edge(k), edge(q)];
  if (!stats) return axes.flatMap(row => row.sort((a,b) => a-b)).map(x => x/7);
  const key = k.map((_, i) => axes.reduce((n, row) => n * 8 + row[i], 0));
  const order = [0,1,2,3].sort((a,b) => key[a]-key[b]);
  return axes.flatMap(row => order.map(i => row[i]/7)).concat(stats.map((v,i) => v/scale[i]));
}

/** Inferência opcional da rede treinada em gpu/treinar.py. Só no cliente local. */
export function loadQueenValue(path: string) {
  const model = JSON.parse(readFileSync(path, "utf8"));
  const v2 = model?.format === "kqk8-v2";
  const sizes = v2 ? [32, 64, 32, 4] : [24, 64, 32, 1];
  const vector = (arr: unknown, size: number) => Array.isArray(arr) &&
    arr.length === size && arr.every(x => Number.isFinite(x) && Math.abs(x) < 1000);
  if ((!v2 && model?.format !== "kqk8-v1") || !Array.isArray(model.layers) || model.layers.length !== 6)
    throw Error("Modelo incompatível com o final 8⁴.");
  const layers = sizes.slice(1).map((size, i) => {
    const weights: number[][] = model.layers[i * 2], bias: number[] = model.layers[i * 2 + 1];
    if (!Array.isArray(weights) || weights.length !== size || !weights.every(row => vector(row, sizes[i])) ||
        !vector(bias, size)) throw Error("Pesos inválidos.");
    return { weights, bias };
  });
  function predict(k: Position, q: Position, d: Position, stats?: number[]) {
    if (v2 && stats?.length !== 8) throw Error("Faltam as medidas das fugas do rei.");
    let input = queenFeatures(k,q,d, v2 ? stats : undefined);
    for (const [index, { weights, bias }] of layers.entries()) {
      input = weights.map((row, i) => {
        let value = bias[i];
        for (let j = 0; j < row.length; j++) value += row[j] * input[j];
        return index === 2 ? value : Math.max(0, value);
      });
    }
    return input.map(z => 1 / (1 + Math.exp(-z)));
  }
  function value(k: Position, q: Position, d: Position, stats?: number[]) {
    const p = predict(k,q,d,stats);
    if (!v2) return p[0];
    return (p[0] + p[1] + 3*p[2] + 3*p[3]) / 8;
  }
  return Object.assign(value, { territory: v2, predict });
}
