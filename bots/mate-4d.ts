import { loadQueenValue } from "./valor-4d";
import { SIEGE_MODES } from "../core/src/strategy";
import { Board, defaultRules, isInCheck, type EngineGame } from "../core/src/index";
import { chooseBotMove, playBotMove, type BotOptions } from "../core/src/bots";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
const { values } = parseArgs({ options: {
  ataque: { type: "string" },
  modelo: { type: "string" },
  referencia: { type: "string" },
  config: { type: "string", default: "atual" },
  serie: { type: "string", default: "finais" },
  seed: { type: "string", default: "1" },
  plies: { type: "string", default: "64" },
  partidas: { type: "string", default: "12" },
  nos: { type: "string" },
  defesa: { type: "string" },
  ms: { type: "string" },
} });
const { config, serie: series } = values;
const first = Number(values.seed), amount = Number(values.partidas);
const plies = series === "mate1" ? 1 : Number(values.plies);
const budget = Number(values.nos ?? values.ms ?? 240);
const defense = Number(values.defesa ?? budget);
const cubes: Record<string, number> = { cubo4: 4, cubo5: 5, cubo6: 6, cubo8: 8, provas8: 8 };
if (!values.referencia || !["atual", "ordem", "canto", "fugas", "combinado", "pressao", "forcado", "tres", ...SIEGE_MODES].includes(config) ||
    !["mate1", "finais", "amplo", ...Object.keys(cubes)].includes(series) || ((values.nos !== undefined || values.defesa !== undefined) && values.ms !== undefined) ||
    ![first, amount, budget, defense, plies].every(n => Number.isSafeInteger(n) && n > 0)) {
  throw Error("Informe --referencia, uma configuração válida e um orçamento positivo em --nos ou --ms.");
}
if (values.modelo && (config === "atual" || cubes[series] !== 8)) throw Error("Escolha --serie cubo8 ou provas8 e uma configuração de ataque.");
const queenValue = values.modelo ? loadQueenValue(values.modelo) : undefined;
const mode = config as BotOptions["mate4d"];
const reference: typeof chooseBotMove = (await import(pathToFileURL(resolve(values.referencia)).href)).chooseBotMove;
const attack: typeof chooseBotMove = values.ataque
  ? (await import(pathToFileURL(resolve(values.ataque)).href)).chooseBotMove : chooseBotMove;
const tests: { k: number[]; q: number[]; d: number[]; ply: number }[] = series === "provas8"
  ? JSON.parse(readFileSync(new URL("./provas8.json", import.meta.url), "utf8")) : [];
if (series === "provas8" && first + amount - 1 > tests.length) throw Error("Use índices de 1 a 60 em provas8.");
function randomSource(seed: number) {
  return () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296);
}
function makeGame(seed: number, random: () => number): EngineGame {
  const sizes = cubes[series] ? Array<number>(4).fill(cubes[series])
    : series === "amplo" ? [6, 6, 3, 3]
    : seed % 2 ? [5, 5, 2, 2] : [4, 4, 3, 2];
  const board = new Board({ dimensions: 4, sizes, numPlayers: 2, turnOrder: [0, 1], promotions: [null, null] });
  const sample = () => sizes.map(size => Math.floor(random() * size));
  if (series === "provas8") {
    const { k, q, d } = tests[seed-1];
    board.place(k, { player: 0, kind: "king" });
    board.place(d, { player: 1, kind: "king" });
    board.place(q, { player: 0, kind: "queen" });
  } else if (series === "mate1") {
    const axis = seed % 2;
    const flip = sizes.map(() => random() < 0.5);
    const location = (x: number, y: number) => sizes.map((size, i) => {
      const v = i === axis ? x : i === 1 - axis ? y : 0;
      return flip[i] ? size - 1 - v : v;
    });
    board.place(location(0, 0), { player: 1, kind: "king" });
    board.place(location(2, 0), { player: 0, kind: "king" });
    board.place(location(1, 2), { player: 0, kind: "queen" });
  } else {
    for (;;) {
      const attacker = sample(), defender = sample(), queen = sample();
      if (attacker.every((v, i) => Math.abs(v - defender[i]) <= 1) ||
          [attacker, defender].some(pos => pos.every((v, i) => v === queen[i]))) continue;
      board.place(attacker, { player: 0, kind: "king" });
      board.place(defender, { player: 1, kind: "king" });
      board.place(queen, { player: 0, kind: "queen" });
      if (!isInCheck(board, 1)) break;
      board.take(attacker);
      board.take(defender);
      board.take(queen);
    }
  }
  return { board, rules: defaultRules(4), scores: [0, 0], history: [], scoreLog: [], eliminated: [],
    lastMover: null, result: null, drawProposal: null, time: { flagged: [false, false] } };
}
for (let seed = first; seed < first + amount; seed++) {
  const game = makeGame(seed, randomSource(seed));
  const forced = tests[seed-1]?.ply;
  const limit = forced ? 2 * forced - 1 : plies;
  const initial = game.board.snapshot().cells;
  let mateReplies = 0;
  const mate3: number[] = [];
  let nodes = 0, depth = 0, turns = 0, ms = 0;
  for (let ply = 0; !game.result && ply < limit; ply++) {
    const attacker = game.board.currentPlayer === 0;
    const pick = attacker && config !== "atual" ? attack : reference;
    const start = performance.now();
    const decision = pick({ ...game, board: game.board.snapshot() }, "mestre", {
      maxMs: values.ms === undefined ? Infinity : budget,
      maxNodes: values.ms === undefined ? (attacker ? budget : defense) : Infinity, timed: true,
      queenValue: attacker ? queenValue : undefined,
      random: randomSource(seed * 1009 + ply), mate4d: attacker && config !== "atual" ? mode : undefined,
    });
    if (attacker) {
      if (decision.forcedMateIn === 3) mate3.push(ply);
      mateReplies += decision.mateReplies ?? 0;
      nodes += decision.nodes;
      depth += decision.depth;
      turns++;
      ms += performance.now() - start;
    }
    if (!decision.move) throw new Error("Posição sem lance");
    playBotMove(game, decision.move);
  }
  const result = game.result?.type;
  console.log(JSON.stringify({ config, modelo: !!queenValue, series, seed, budget, defense, plies: limit, forced, unidade: values.ms === undefined ? "nos" : "ms",
    outcome: result ?? "limite", nodes, depth, turns, ms, initial, mateReplies, mate3,
    trace: game.history.filter(h => h.type === "move").map(h => [h.from, h.to]) }));
}
