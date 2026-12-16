import { models, revision } from "./modelos";
import { pairs } from "./duplas";
import { performance } from "node:perf_hooks";
import { parseArgs } from "node:util";
import { Board, defaultRules, resolveGame, standard2D, type EngineGame } from "../core/src/index";
import { BOT_LEVELS, chooseBotMove, playBotMove, type BotLevel } from "../core/src/bots";

const { values } = parseArgs({ options: {
  rounds: { type: "string", default: "2" },
  plies: { type: "string", default: "100" },
  case: { type: "string" },
  nodes: { type: "string" },
  tempo: { type: "boolean" },
  modelos: { type: "boolean" },
  trace: { type: "boolean" },
} });
const rounds = Number(values.rounds);
const maxPlies = Number(values.plies);
const nodes = values.nodes === undefined ? undefined : Number(values.nodes);
if (!Number.isSafeInteger(rounds) || rounds < 1 || !Number.isSafeInteger(maxPlies) ||
    maxPlies < 1 || (nodes !== undefined && (!Number.isSafeInteger(nodes) || nodes < 1))) {
  throw new Error("Informe inteiros positivos para --rounds, --plies e --nodes.");
}

function seededRandom(seed: number) {
  return () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
}

function custom(d: number): Board {
  const board = new Board({
    dimensions: d, sizes: d === 3 ? [5, 5, 3] : [4, 4, 3, 3], numPlayers: 3,
    turnOrder: [2, 0, 1], promotions: [{ axis: 1, value: 4 }, { axis: 0, value: 0 }, { axis: 2, value: 2 }]
      .map((plane, i) => i === 0 && d === 4 ? { axis: 1, value: 3 } : plane),
    promotionOptions: [["camel", "queen"], ["rook"], ["balloon", "knight"]],
  });
  const pos = (x: number, y: number, z: number, w: number) => d === 3 ? [x, y, z] : [x, y, z, w];
  board.place(pos(0, 0, 0, 0), { player: 0, kind: "king" });
  board.place(pos(0, 1, 0, 0), { player: 0, kind: "pawn" });
  board.place(pos(1, 0, 0, 0), { player: 0, kind: "joker" });
  board.place(pos(3, 3, 0, 2), { player: 1, kind: "king" });
  board.place(pos(2, 3, 0, 2), { player: 1, kind: "pawn" });
  board.place(pos(3, 2, 0, 2), { player: 1, kind: "grasshopper" });
  board.place(pos(3, 0, 2, 0), { player: 2, kind: "king" });
  board.place(pos(3, 0, 1, 0), { player: 2, kind: "pawn" });
  board.place(pos(3, 1, 2, 0), { player: 2, kind: d === 3 ? "unicorn" : "balloon" });
  board.place(pos(1, 1, 1, 1), { player: -1, kind: "wall" });
  return board;
}

const cases: { name: string; board: () => Board; levels: BotLevel[] }[] = values.modelos
  ? models.map(model => ({
    name: model.id, board: model.board, levels: Array<BotLevel>(model.numPlayers).fill("mestre"),
  })) : [
  { name: "base", board: () => standard2D(), levels: ["aleatorio", "capturador"] },
  { name: "tatico", board: () => standard2D(), levels: ["capturador", "tatico"] },
  { name: "estrategista", board: () => standard2D(), levels: ["tatico", "estrategista"] },
  { name: "pato", board: () => standard2D(true), levels: ["tatico", "estrategista"] },
  { name: "3d-pontos", board: () => custom(3), levels: ["capturador", "tatico", "estrategista"] },
  { name: "4d-pontos", board: () => custom(4), levels: ["capturador", "tatico", "estrategista"] },
  ...[2, 3, 4].map(d => ({
    name: d + "d-times", board: () => pairs(d),
    levels: ["mestre", "estrategista", "mestre", "estrategista"] as BotLevel[],
  })),
];

if (values.case && !cases.some((item) => item.name === values.case)) {
  throw new Error("Cenário desconhecido. Opções: " + cases.map((item) => item.name).join(", "));
}

const stats = new Map<BotLevel, { ms: number[]; depth: number; nodes: number }>();
for (const scenario of cases.filter((item) => !values.case || item.name === values.case)) {
  for (let round = 0; round < rounds; round++) {
    const board = scenario.board();
    const rules = defaultRules(board.d);
    if (!values.modelos && board.numPlayers > 2 && (!board.teams || board.d === 3)) {
      rules.victory = "score";
      rules.pieceFate = board.teams || round % 2 === 0 ? "inert" : "remove";
      rules.kingless = board.teams || round % 2 === 0 ? "continue" : "eliminate";
    }
    const game: EngineGame = {
      board, rules, result: null, scores: Array(board.numPlayers).fill(0),
      eliminated: [], history: [], scoreLog: [], lastMover: null, drawProposal: null,
      time: { flagged: Array(board.numPlayers).fill(false) },
    };
    const lineup = scenario.levels.map((_, p) => scenario.levels[(p + round) % board.numPlayers]);
    const seed = 1397 + (values.modelos ? round : Math.floor(round / (board.teams ? 2 : board.numPlayers)));
    const random = seededRandom(seed);
    resolveGame(game);
    for (let ply = 0; !game.result && ply < maxPlies; ply++) {
      const level = !values.modelos && ply < 4 && board.numPlayers === 2 ? "aleatorio" : lineup[board.currentPlayer];
      const started = performance.now();
      const decision = chooseBotMove({ ...game, board: board.snapshot() }, level, {
        maxMs: values.tempo ? undefined : Infinity, maxNodes: nodes, random,
      });
      if (!decision.move) {
        if (values.modelos) throw Error("Sem lance em " + scenario.name + " na jogada " + (ply + 1));
        console.log("Posição estagnada, sem lances.");
        break;
      }
      const stat = stats.get(level) ?? { ms: [], depth: 0, nodes: 0 };
      stat.ms.push(performance.now() - started);
      stat.depth += decision.depth;
      stat.nodes += decision.nodes;
      stats.set(level, stat);
      playBotMove(game, decision.move);
      if (values.trace) console.log(JSON.stringify(game.history[ply]));
    }
    const result = game.result as EngineGame["result"];
    const winner = result && "winner" in result ? result.winner : null;
    const counts = game.history.reduce((acc, entry) => {
      if (entry.type === "move") {
        if (entry.captured) acc.capturas++;
        if (entry.promoted) acc.promocoes++;
        if (entry.castling) acc.roques++;
        if (entry.capturedAt) acc.enPassant++;
        if (entry.duck) acc.pato++;
      }
      return acc;
    }, { capturas: 0, promocoes: 0, roques: 0, enPassant: 0, pato: 0 });
    console.log(JSON.stringify({
      caso: scenario.name, revisao: values.modelos ? revision : undefined, rodada: round + 1, seed, lineup, lances: game.history.length - Number(!!result),
      resultado: result?.type ?? "sem resultado", vencedor: winner === null ? null : lineup[winner],
      times: board.teams, pontos: game.scores, eliminados: game.eliminated, ...counts,
    }));
  }
}
for (const [level, stat] of stats) {
  const count = stat.ms.length;
  stat.ms.sort((a, b) => a - b);
  console.log(JSON.stringify({
    nivel: level, jogadas: count, profundidadeMedia: +(stat.depth / count).toFixed(2),
    nosMedios: Math.round(stat.nodes / count), p50ms: +stat.ms[Math.floor(count * 0.50)].toFixed(1),
    p95ms: +stat.ms[Math.floor(count * 0.95)].toFixed(1),
  }));
}
