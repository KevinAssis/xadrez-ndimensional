export interface MatchScore {
  white: string;
  black: string;
  score: number;
}

const SCALE = 400 / Math.log(10);

function solve(matrix: number[][], rhs: number[]): number[] {
  const rows = matrix.map((row, i) => [...row, rhs[i]]);
  for (let i = 0; i < rows.length; i++) {
    const pivot = rows[i][i];
    rows[i] = rows[i].map((value) => value / pivot);
    for (let j = 0; j < rows.length; j++) {
      if (i === j) continue;
      const factor = rows[j][i];
      rows[j] = rows[j].map((value, k) => value - factor * rows[i][k]);
    }
  }
  return rows.map((row) => row.at(-1)!);
}

export function fitRatings(games: MatchScore[], anchor: string, anchorElo: number) {
  const connected = new Set([anchor]);
  for (let size = 0; size !== connected.size;) {
    size = connected.size;
    for (const { white, black } of games) {
      if (connected.has(white)) connected.add(black);
      if (connected.has(black)) connected.add(white);
    }
  }
  const names = [...connected].filter((name) => name !== anchor);
  const pairs = new Map<string, { a: number; b: number; sum: number; count: number }>();
  for (const game of games) {
    if (!connected.has(game.white) || !connected.has(game.black)) continue;
    const white = names.indexOf(game.white);
    const black = names.indexOf(game.black);
    const [a, b] = white < black ? [white, black] : [black, white];
    const key = a + "," + b;
    // Um empate de regularização por confronto evita Elo infinito em varridas.
    const pair = pairs.get(key) ?? { a, b, sum: 0.5, count: 1 };
    pair.sum += a === white ? game.score : 1 - game.score;
    pair.count++;
    pairs.set(key, pair);
  }
  const values = names.map(() => 0);
  function derivatives() {
    const matrix = names.map(() => names.map(() => 0));
    const gradient = names.map(() => 0);
    for (const { a, b, sum, count } of pairs.values()) {
      const p = 1 / (1 + Math.exp((values[b] ?? 0) - (values[a] ?? 0)));
      const diff = sum - count * p;
      const precision = count * p * (1 - p);
      if (a >= 0) {
        gradient[a] += diff;
        matrix[a][a] += precision;
      }
      if (b >= 0) {
        gradient[b] -= diff;
        matrix[b][b] += precision;
      }
      if (a >= 0 && b >= 0) {
        matrix[a][b] -= precision;
        matrix[b][a] -= precision;
      }
    }
    return { matrix, gradient };
  }
  for (let i = 0; i < 30; i++) {
    const { matrix, gradient } = derivatives();
    const step = solve(matrix, gradient);
    step.forEach((value, j) => { values[j] += Math.max(-1, Math.min(1, value)); });
    if (step.every((value) => Math.abs(value) < 1e-7)) break;
  }
  const { matrix } = derivatives();
  return Object.fromEntries(names.map((name, j) => {
    const elo = anchorElo + SCALE * values[j];
    const variance = solve(matrix, names.map((_, k) => Number(k === j)))[j];
    const margin = 1.645 * SCALE * Math.sqrt(variance);
    const played = games.filter((game) => game.white === name || game.black === name);
    return [name, {
      elo: Math.round(elo), low: Math.round(elo - margin), high: Math.round(elo + margin),
      games: played.length,
      points: played.reduce((sum, game) => sum + (game.white === name ? game.score : 1 - game.score), 0),
    }];
  }));
}
