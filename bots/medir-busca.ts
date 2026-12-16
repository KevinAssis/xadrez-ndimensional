/** Mede versões na mesma posição, alternando a ordem e aquecendo ambas. */
import { models, revision } from "./modelos";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { deepStrictEqual } from "node:assert";
import { defaultRules, standard2D, type EngineGame } from "../core/src/index";
import { chooseBotMove, playBotMove, type BotPosition } from "../core/src/bots";

const { values } = parseArgs({ options: {
  modelo: { type: "string" },
  referencia: { type: "string" },
  nos: { type: "string" },
  ms: { type: "string" },
  rodadas: { type: "string", default: "4" },
} });
const byTime = values.ms !== undefined;
const budget = Number(values.ms ?? values.nos ?? 950);
const maxNodes = byTime ? Infinity : budget;
const maxMs = byTime ? budget : Infinity;
const rounds = Number(values.rodadas);
if (!values.referencia || (byTime && values.nos !== undefined) || ![rounds, budget].every(x => Number.isSafeInteger(x) && x > 0)) {
  throw Error("Use --referencia caminho/core/src/bots.ts com --nos ou --ms e --rodadas, todos inteiros positivos.");
}
const reference: typeof chooseBotMove = (await import(pathToFileURL(resolve(values.referencia)).href)).chooseBotMove;
function modelPosition(id: string): BotPosition {
  const model = models.find(m => m.id === id);
  if (!model) throw Error("Modelo desconhecido " + id);
  const board = model.board();
  return { board: board.snapshot(), rules: defaultRules(board.d), scores: board.turnOrder.map(() => 0),
    eliminated: [], history: [], result: null, lastMover: null, time: { flagged: board.turnOrder.map(() => false) } };
}

const book: string[] = JSON.parse(readFileSync(new URL("./posicoes-tempo.json", import.meta.url), "utf8"));
const positions: BotPosition[] = values.modelo ? [modelPosition(values.modelo)] : ["", ...book].map(line => {
  const board = standard2D();
  const game: EngineGame = { board, rules: defaultRules(), scores: [0, 0], eliminated: [],
    history: [], result: null, scoreLog: [], lastMover: null, drawProposal: null, time: { flagged: [false, false] } };
  const pos = (square: string) => [Number(square[1]) - 1, "abcdefgh".indexOf(square[0])];
  for (const move of line.split(" ").filter(Boolean)) {
    playBotMove(game, { from: pos(move), to: pos(move.slice(2)) });
  }
  return { ...game, board: board.snapshot() };
});

const times = [0, 0];
const nodes = [0, 0];
const depths = [0, 0];
for (let r = -1; r < rounds; r++) {
  for (const [i, position] of positions.entries()) {
    const run = (index: number) => {
      let seed = 1000 + 10 * r + i;
      const random = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296);
      const pick = index === 0 ? reference : chooseBotMove;
      const start = performance.now();
      const result = pick(position, "mestre", { random, maxNodes, maxMs, timed: true });
      if (r >= 0) {
        times[index] += performance.now() - start;
        nodes[index] += result.nodes;
        depths[index] += result.depth;
      }
      return result;
    };
    const first = r & 1;
    const a = run(first);
    const b = run(1 - first);
    if (!byTime) deepStrictEqual(a, b, "Lance, profundidade ou número de nós divergentes.");
  }
}
const decisions = rounds * positions.length;
const summary = (i: number) => ({
  ms: Math.round(times[i]), nos: nodes[i], profundidadeMedia: depths[i] / decisions,
});
console.log(JSON.stringify({ modelo: values.modelo, revisao: values.modelo ? revision : undefined, decisoes: decisions, referencia: summary(0), atual: summary(1),
  ganhoPercentualNosPorSegundo: +(100 * (nodes[1] * times[0] / (times[1] * nodes[0]) - 1)).toFixed(1) }));
