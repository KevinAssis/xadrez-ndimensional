// Série pareada de transições para finais com e sem mate garantido.
import { parseArgs } from "node:util";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { Board, defaultRules, isInCheck, type EngineGame, type Position } from "../core/src/index";
import { chooseBotMove, playBotMove } from "../core/src/bots";
import { attacksRemaining, tablePosition, winningAttack } from "../core/src/endgame-table";

const { values } = parseArgs({ options: {
  plies: { type: "string", default: "1" },
  referencia: { type: "string" }, nos: { type: "string", default: "950" },
  seed: { type: "string", default: "1" }, partidas: { type: "string", default: "80" },
  serie: { type: "string", default: "trocas" },
} });
const plies = Number(values.plies);
const first = Number(values.seed), count = Number(values.partidas), budget = Number(values.nos);
const problems: { k: number[]; q: number[]; d: number[]; ply: number }[] =
  JSON.parse(readFileSync(new URL("./provas8.json", import.meta.url), "utf8"));
const problemsOnly = values.serie === "vitorias";
if (!values.referencia || ![first,count,budget,plies].every(x => Number.isSafeInteger(x) && x > 0) ||
    (!problemsOnly && values.serie !== "trocas") || (problemsOnly && first+count-1 > problems.length))
  throw Error("Use --referencia <bots.ts> com --serie trocas ou --serie vitorias --partidas 60.");
const reference: typeof chooseBotMove = (await import(pathToFileURL(resolve(values.referencia)).href)).chooseBotMove;

function setup(side: number, k: Position, q: Position, d: Position, kind: "queen" | "amazon") {
  const board = new Board({ dimensions: d.length, sizes: d.map(() => side), numPlayers: 2,
    turnOrder: [0,1], promotions: [null,null] });
  board.place(k, { player: 0, kind: "king" });
  board.place(q, { player: 0, kind });
  board.place(d, { player: 1, kind: "king" });
  return board;
}

function sample(seed: number) {
  if (problemsOnly) {
    const { k, q, d } = problems[seed-1];
    const board = setup(8, k, q, d, "queen");
    const win = winningAttack(board, tablePosition(board)!.table, k, q, d)!;
    // A captura deste cavalo deixa uma vitória comprovada na tabela.
    board.place(win.move.to, { kind: "knight", player: 1 });
    return board;
  }
  const group = (seed-1) % 5;
  const dim = group === 0 ? 3 : 4;
  const side = group === 1 || group === 2 ? 7 : 8;
  const kind = group > 0 && group % 2 === 0 ? "amazon" : "queen";
  let s = Math.imul(seed, 2654435761);
  const random = (n: number) => Math.floor(((s = (Math.imul(s,1664525)+1013904223) >>> 0)/2**32)*n);
  const square = () => Array.from({length: dim}, () => random(side));
  for (let tries = 0; tries < 2000; tries++) {
    const k = square(), q = square(), d = square();
    if (new Set([k,q,d].map(p => p.join())).size !== 3 || d.every((v,i) => Math.abs(v-k[i]) <= 1)) continue;
    const board = setup(side, k, q, d, kind);
    if (isInCheck(board,1)) continue;
    const victim = d.map(x => x+random(3)-1);
    if (!board.isInside(victim) || board.get(victim)) continue;
    const helper = random(2) ? "rook" : "knight";
    board.place(victim, { player: 0, kind: helper });
    const moves = board.legalMoves(victim);
    if (!moves.length) continue;
    const from = moves[random(moves.length)].to;
    if (board.get(from)) continue;
    board.take(victim);
    board.place(from, { player: 0, kind: helper });
    board.place(victim, { player: 1, kind: (["rook","queen",dim === 3 ? "unicorn" : "balloon"] as const)[random(3)] });
    if (isInCheck(board,1) || isInCheck(board,0)) continue;
    const probe = board.forkPosition();
    probe.move(from, victim);
    const reply = probe.legalMoves(d).find(m => m.to.join() === victim.join());
    if (!reply) continue;
    probe.applyGeneratedMove(reply);
    if (winningAttack(probe, tablePosition(probe)!.table, k, q, victim)) continue;
    return board;
  }
  throw Error("Não foi possível montar a posição " + seed);
}

function assess(board: Board, pick: typeof chooseBotMove) {
  const game: EngineGame = { board: board.forkPosition(), history: [], result: null,
    time: { flagged: [false,false] }, scores: [0,0], scoreLog: [], rules: defaultRules(board.d),
    eliminated: [], drawProposal: null, lastMover: null };
  const decision = pick({ ...game, board: board.snapshot() }, "mestre",
    { maxMs: Infinity, maxNodes: budget, timed: true, random: () => 0 });
  const move = decision.move!;
  playBotMove(game, move);
  const next = game.board;
  const pos = tablePosition(next);
  let outcome = "aberto";
  if (game.result) outcome = game.result.type;
  else if (pos) outcome = isFinite(attacksRemaining(pos.table,pos.k,pos.q,pos.d)) ? "forcado" : "semMateForcado";
  else for (const [from] of next.iterPieces(1)) {
    for (const reply of next.legalMoves(from, true)) {
      if (!reply.captures) continue;
      const captured = next.get(reply.to)!;
      const child = next.forkPosition();
      child.applyGeneratedMove(reply);
      const p = tablePosition(child);
      if (captured.kind === "queen" || captured.kind === "amazon") outcome = "perdePrincipal";
      else if (p && outcome === "aberto" && !winningAttack(child,p.table,p.k,p.q,p.d)) outcome = "semMateForcado";
    }
  }
  const trace = [move];
  while (trace.length < plies && !game.result) {
    const player = game.board.currentPlayer;
    const bot = player === 0 ? pick : chooseBotMove;
    const step = bot({ ...game, board: game.board.snapshot() }, "mestre",
      { maxMs: Infinity, maxNodes: budget, timed: true, random: () => 0 });
    playBotMove(game, step.move!);
    trace.push(step.move!);
  }
  return { move, outcome, depth: decision.depth, nodes: decision.nodes,
    ...(plies > 1 && { trace, result: game.result?.type ?? "limite",
      winner: game.result && "winner" in game.result ? game.result.winner : null, remaining: [...game.board.iterPieces()].map(([,p]) => [p.player,p.kind]) }) };
}

for (let seed = first; seed < first + count; seed++) {
  const board = sample(seed);
  console.log(JSON.stringify({ seed, budget, series: values.serie, side: board.sizes[0], initial: board.snapshot().cells,
    before: assess(board,reference), after: assess(board,chooseBotMove) }));
}
