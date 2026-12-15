import { Position } from "./types";

/** Chave única de uma posição (ex.: "1_4" ou "2_0_3"). */
export function posKey(pos: Position): string {
  if (pos.length === 2) return pos[0] + "_" + pos[1];
  if (pos.length === 3) return pos[0] + "_" + pos[1] + "_" + pos[2];
  if (pos.length === 4) return pos[0] + "_" + pos[1] + "_" + pos[2] + "_" + pos[3];
  return pos.join("_");
}

export function posFromKey(key: string): Position {
  return key.split("_").map(Number);
}

export function addPositions(a: Position, b: Position): Position {
  return a.map((v, i) => v + b[i]);
}

export function inBounds(pos: Position, sizes: readonly number[]): boolean {
  return (
    pos.length === sizes.length &&
    pos.every((v, i) => Number.isInteger(v) && v >= 0 && v < sizes[i])
  );
}

export function equals(a: Position, b: Position): boolean {
  return a.length === b.length && a.every((v, i) => v === b[i]);
}

/**
 * Todas as combinações de sinais (+1/-1) para `k` dimensões, no ordenamento
 * binário (máscara 0..2^k-1).
 */
export function signCombinations(k: number): number[][] {
  const res: number[][] = [];
  for (let mask = 0; mask < 1 << k; mask++) {
    res.push(
      Array.from({ length: k }, (_, i) => (mask & (1 << i) ? 1 : -1))
    );
  }
  return res;
}

/**
 * Subconjuntos de {0..n-1} com tamanho entre `minSize` e `maxSize` (opcional).
 * Ex.: subsets(4, 2, 2) -> [[0,1],[0,2],[0,3],[1,2],[1,3],[2,3]].
 */
export function subsets(n: number, minSize: number, maxSize?: number): number[][] {
  const out: number[][] = [];
  const total = 1 << n;
  for (let mask = 1; mask < total; mask++) {
    const set: number[] = [];
    for (let i = 0; i < n; i++) if (mask & (1 << i)) set.push(i);
    if (
      set.length >= minSize &&
      (maxSize === undefined || set.length <= maxSize)
    ) {
      out.push(set);
    }
  }
  return out;
}
