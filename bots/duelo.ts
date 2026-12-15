/** Partidas pareadas por abertura, trocando as cores, com orçamento igual. */
import { pairs as teamBoard } from "./duplas";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { standard2D, defaultRules, type EngineGame } from "../core/src/index";
import { chooseBotMove, playBotMove, parseBotLevel, type BotLevel } from "../core/src/bots";

const { values } = parseArgs({ options: {
  caso: { type: "string", default: "classico" },
  seed: { type: "string", default: "1397" },
  nodes: { type: "string" },
  ms: { type: "string" },
  plies: { type: "string", default: "140" },
  pairs: { type: "string", default: "1" },
  handicap: { type: "boolean" },
  trace: { type: "boolean" },
  rival: { type: "string", default: "4" },
  referencia: { type: "string" },
  controle: { type: "boolean" },
} });
const scenario = values.caso;
if (!["classico", "pato", "2d-times", "3d-times", "4d-times", "4d-frontal"].includes(scenario)) {
  throw Error("Escolha --caso classico, pato, 2d-times, 3d-times, 4d-times ou 4d-frontal.");
}
if (values.handicap && scenario !== "classico") throw Error("Use --handicap no cenário clássico.");
if (values.controle && !values.referencia) throw Error("Informe --referencia para jogar o controle com o mesmo motor dos dois lados.");
const seed = Number(values.seed), pairs = Number(values.pairs);
const maxMs = values.ms === undefined ? Infinity : Number(values.ms);
const maxNodes = Number(values.nodes ?? (values.ms === undefined ? 950 : Infinity)), plies = Number(values.plies);
const rival = parseBotLevel(Number(values.rival)) ?? parseBotLevel(values.rival);
if (plies < 4 || ![seed, pairs, plies, ...[maxMs, maxNodes].filter(x => x !== Infinity)].every(x => Number.isSafeInteger(x) && x > 0) ||
    (maxNodes === Infinity && maxMs === Infinity) || !rival) throw Error("Informe inteiros positivos e um rival válido.");

// A referência usa seu próprio motor, importado de uma cópia confiável do projeto.
const pickRival: typeof chooseBotMove = values.referencia
  ? (await import(pathToFileURL(resolve(values.referencia)).href)).chooseBotMove
  : chooseBotMove;

function randomSource(n: number) {
  return () => ((n = (Math.imul(n, 1664525) + 1013904223) >>> 0) / 4294967296);
}

function match(id: number, side: number, rival: BotLevel) {
  const board = scenario === "4d-frontal" ? teamBoard(4, true)
    : scenario.endsWith("-times") ? teamBoard(Number(scenario[0])) : standard2D(scenario === "pato");
  const rules = defaultRules(board.d);
  if (board.d === 3) {
    rules.victory = "score";
    rules.pieceFate = "inert";
    rules.kingless = "continue";
  }
  const team = (player: number) => board.teams?.[player] ?? player;
  const game: EngineGame = { board, rules, scores: board.turnOrder.map(() => 0), eliminated: [],
    history: [], result: null, scoreLog: [], lastMover: null, drawProposal: null,
    time: { flagged: board.turnOrder.map(() => false) } };
  // Abertura comum de quatro meios-lances, mantendo os peões da coluna a.
  const random = randomSource(id);
  for (let i = 0; scenario === "classico" && i < 4; i++) {
    const moves = [...board.iterPieces(board.currentPlayer)].flatMap(([from]) => board.legalMoves(from))
      .filter(m => m.from[1] !== 0 && !m.captures);
    playBotMove(game, moves[Math.floor(random() * moves.length)]);
  }
  if (values.handicap) board.take([side ? 6 : 1, 0]);
  const stats = [0, 1].map(() => ({ ms: 0, depth: 0, nodes: 0, moves: 0, captures: 0, checks: 0, promotions: 0 }));
  for (let ply = game.history.length; ply < plies && !game.result; ply++) {
    const player = team(board.currentPlayer);
    const s = stats[player === side ? 0 : 1];
    const start = performance.now();
    const pick = player === side && !values.controle ? chooseBotMove : pickRival;
    const decision = pick({ ...game, board: board.snapshot() }, player === side ? "mestre" : rival,
      { maxNodes, maxMs, timed: true, random: randomSource(id * 1009 + ply) });
    s.ms += performance.now() - start;
    s.depth += decision.depth;
    s.nodes += decision.nodes;
    s.moves++;
    if (!decision.move) throw Error("Posição sem lance e sem resultado");
    playBotMove(game, decision.move);
    const entry = game.history[ply];
    if (entry.type === "move") {
      s.captures += Number(!!entry.captured);
      s.checks += entry.checks.length;
      s.promotions += Number(!!entry.promoted);
    }
  }
  const result = game.result;
  const outcome = !result ? "limite" : result.type === "draw" || result.winner === null ? "empate" :
    team(result.winner) === side ? "vitória" : "derrota";
  const trace = values.trace ? game.history.map(m => m.type === "move" ?
    m.from.join("") + (m.captured ? "x" : "-") + m.to.join("") + (m.promoted ? "=" + m.promoted : "") +
      (m.duck ? "@" + m.duck.to.join("") : "") + (m.checks.length ? "+" : "") : m.type).join(" ") : undefined;
  console.log(JSON.stringify({ caso: scenario, seed: id, side, rival, referencia: !!values.referencia,
    controle: values.controle, maxNodes, maxMs, handicap: !!values.handicap, outcome, stats, trace }));
  return outcome;
}

const totals: Record<string, number> = {};
for (let i = 0; i < pairs; i++) for (const side of [0, 1]) {
  const result = match(seed + i, side, rival);
  totals[result] = (totals[result] ?? 0) + 1;
}
console.log(JSON.stringify({ totals }));
