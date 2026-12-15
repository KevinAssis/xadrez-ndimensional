import { readFileSync } from "node:fs";

/** Inferência opcional da rede treinada em gpu/treinar.py. Só no cliente local. */
export function loadQueenValue(path: string) {
  const model = JSON.parse(readFileSync(path, "utf8"));
  const sizes = [24, 64, 32, 1];
  const vector = (arr: unknown, size: number) => Array.isArray(arr) &&
    arr.length === size && arr.every(x => Number.isFinite(x) && Math.abs(x) < 1000);
  if (model?.format !== "kqk8-v1" || !Array.isArray(model.layers) || model.layers.length !== 6)
    throw Error("Modelo incompatível com o final 8⁴.");
  const layers = sizes.slice(1).map((size, i) => {
    const weights: number[][] = model.layers[i * 2], bias: number[] = model.layers[i * 2 + 1];
    if (!Array.isArray(weights) || weights.length !== size || !weights.every(row => vector(row, sizes[i])) ||
        !vector(bias, size)) throw Error("Pesos inválidos.");
    return { weights, bias };
  });
  return (k: readonly number[], q: readonly number[], d: readonly number[]) => {
    const delta = (a: readonly number[], b: readonly number[]) => a.map((x, i) => Math.abs(x - b[i]));
    const edge = (a: readonly number[]) => a.map(x => Math.min(x, 7-x));
    let input = [delta(k,d), delta(q,d), delta(k,q), edge(d), edge(k), edge(q)]
      .flatMap(row => row.sort((a,b) => a-b)).map(x => x/7);
    for (const { weights, bias } of layers) {
      input = weights.map((row, i) => {
        let value = bias[i];
        for (let j = 0; j < row.length; j++) value += row[j] * input[j];
        return weights.length === 1 ? value : Math.max(0, value);
      });
    }
    return 1 / (1 + Math.exp(-input[0]));
  };
}
