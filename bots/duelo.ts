/** Partidas pareadas por abertura, trocando as cores, com orçamento igual. */
import { models } from "./modelos";
import { pairs as teamBoard, pawnChains } from "./duplas";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { Board, standard2D, defaultRules, type EngineGame } from "../core/src/index";
import { chooseBotMove, playBotMove, parseBotLevel, isBotStyle, type BotLevel } from "../core/src/bots";

const { values } = parseArgs({ options: {
  estilo: { type: "string" },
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
  plano: { type: "string" },
  meio: { type: "string" },
  estrutura: { type: "string" },
} });
const style = isBotStyle(values.estilo) ? values.estilo : undefined;
if (values.estilo !== undefined && (!style || values.controle || values.caso === "pato" || values.caso === "3d-times" ||
    values.estrutura || values.meio || values.plano)) throw Error("Teste um estilo válido isoladamente em partidas por último rei sem Pato.");
const scenario = values.caso;
const model = models.find(item => item.id === scenario);
const sides = [...new Set(model?.teams ?? [0, 1])];
if (model && (sides.length !== 2 || (model.numPlayers > 2 && !model.teams))) {
  throw Error("A comparação requer um modelo de duelo ou com dois times.");
}
const plan = values.plano;
const chains = scenario === "3d-cadeias" || scenario === "4d-cadeias";
const mode = values.meio;
if (mode !== undefined && mode !== "atividade" && mode !== "peoes" && mode !== "coordenacao" && mode !== "mobilidade") {
  throw Error("Use --meio atividade, peoes, coordenacao ou mobilidade.");
}
const development = mode;
const experiment = values.estrutura;
if (experiment !== undefined && experiment !== "postos" && experiment !== "ruptura" &&
    experiment !== "apoio" && experiment !== "completa" && experiment !== "parceria") {
  throw Error("Use --estrutura postos, ruptura, apoio, parceria ou completa.");
}
const structure = experiment;
if (structure === "parceria" && !scenario.endsWith("-times") && scenario !== "4d-frontal" && !chains && !model?.teams) {
  throw Error("Use --estrutura parceria em um cenário com equipes.");
}
if ((development || structure) && (values.controle || scenario === "pato" || scenario === "3d-times")) {
  throw Error("Use --meio ou --estrutura em partidas por último rei sem Pato nem --controle.");
}
if (plan !== undefined && (!["escolta", "continuidade"].includes(plan) ||
    !["4d-times", "4d-frontal"].includes(scenario) || values.controle)) {
  throw Error("Use --plano escolta ou continuidade numa partida 4D sem --controle.");
}
if (!model && !["classico", "pato", "2d-times", "3d-times", "4d-times", "4d-frontal", "4d-cheio", "3d-cadeias", "4d-cadeias"].includes(scenario)) {
  throw Error("Escolha --caso classico, pato, 2d-times, 3d-times, 4d-times, 4d-frontal, 4d-cheio, 3d-cadeias, 4d-cadeias ou um ID do catálogo.");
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

function crowdedBoard() {
  const board = new Board({ dimensions: 4, sizes: [6, 6, 2, 2], numPlayers: 2,
    turnOrder: [0, 1], promotions: [5, 0].map(value => ({ axis: 0, value })) });
  const rows = [["rook", "knight", "queen", "king", "bishop", "rook"],
    ["bishop", "knight", "unicorn", "balloon", "knight", "bishop"]] as const;
  for (const player of [0, 1]) {
    rows.forEach((row, layer) => row.forEach((kind, col) => {
      board.place([player ? 5 : 0, col, layer, player], { player, kind });
      board.place([player ? 4 : 1, col, layer, player], { player, kind: "pawn" });
    }));
  }
  return board;
}

function match(id: number, side: number, rival: BotLevel) {
  const board = model ? model.board() : chains ? pawnChains(scenario === "3d-cadeias" ? 3 : 4)
    : scenario === "4d-cheio" ? crowdedBoard() : scenario === "4d-frontal" ? teamBoard(4, true)
    : scenario.endsWith("-times") ? teamBoard(Number(scenario[0])) : standard2D(scenario === "pato");
  const rules = defaultRules(board.d);
  if (scenario === "3d-times") {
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
  for (let i = 0; (model || scenario === "classico" || scenario === "4d-cheio" || chains) && i < 4 && !game.result; i++) {
    const moves = [...board.iterPieces(board.currentPlayer)].flatMap(([from]) => board.legalMoves(from))
      .filter(m => m.from[1] !== 0 && !m.captures);
    if (!moves.length) break;
    playBotMove(game, moves[Math.floor(random() * moves.length)]);
  }
  if (values.handicap) board.take([side ? 6 : 1, 0]);
  const stats = [0, 1].map(() => ({ ms: 0, depth: 0, nodes: 0, moves: 0, captures: 0, checks: 0, promotions: 0 }));
  const developed = [new Set<number>(), new Set<number>()];
  const pawnLosses = [0, 0];
  const previousPlans = new Map<number, number>();
  let plans = 0;
  let resumedPlans = 0;
  for (let ply = game.history.length; ply < plies && !game.result; ply++) {
    const player = team(board.currentPlayer);
    const index = player === side ? 0 : 1;
    const s = stats[index];
    const start = performance.now();
    const pick = player === side && !values.controle ? chooseBotMove : pickRival;
    const slot = board.currentPlayer;
    const previousPawn = previousPlans.get(slot);
    const decision = pick({ ...game, board: board.snapshot() }, player === side ? "mestre" : rival,
      { maxNodes, maxMs, timed: true, random: randomSource(id * 1009 + ply),
        style: player === side ? style : undefined,
        structure: player === side ? structure : (structure && !values.referencia ? false : undefined),
        development: player === side ? development : (development && !values.referencia ? false : undefined),
        escort: plan && player === side ? { previousPawn: plan === "continuidade" ? previousPawn : undefined } : undefined });
    if (decision.escortPawn !== undefined) {
      plans++;
      if (decision.escortPawn === previousPawn) resumedPlans++;
      previousPlans.set(slot, decision.escortPawn);
    } else {
      previousPlans.delete(slot);
    }
    s.ms += performance.now() - start;
    s.depth += decision.depth;
    s.nodes += decision.nodes;
    s.moves++;
    if (!decision.move) throw Error("Posição sem lance e sem resultado");
    const moving = board.get(decision.move.from)!;
    if (ply < 24 && moving.kind !== "pawn" && moving.kind !== "king" && moving.id !== undefined) {
      developed[index].add(moving.id);
    }
    playBotMove(game, decision.move);
    const entry = game.history[ply];
    if (entry.type === "move") {
      const prior = game.history[ply - 1];
      if (prior?.type === "move" && prior.piece === "pawn" && entry.captured &&
          prior.to.join() === entry.to.join()) pawnLosses[team(prior.player) === side ? 0 : 1]++;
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
    controle: values.controle, maxNodes, maxMs, handicap: !!values.handicap, outcome, stats, trace,
    ...(style ? { estilo: style } : {}),
    ...(structure ? { estrutura: structure } : {}),
    ...(development || structure ? { meio: development, developed: developed.map(set => set.size), pawnLosses } : {}),
    ...(plan ? { plano: plan, planos: plans, retomadas: resumedPlans } : {}) }));
  return outcome;
}

const totals: Record<string, number> = {};
for (let i = 0; i < pairs; i++) for (const side of sides) {
  const result = match(seed + i, side, rival);
  totals[result] = (totals[result] ?? 0) + 1;
}
console.log(JSON.stringify({ totals }));
