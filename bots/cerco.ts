// Compare ataques nas mesmas posições contra uma defesa fixa.
import { distinctArenas, revision } from "./modelos";
import { parseArgs } from "node:util";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { Board, defaultRules, isInCheck, type EngineGame, type Position } from "../core/src/index";
import { chooseBotMove, playBotMove } from "../core/src/bots";

const { values } = parseArgs({ options: {
  referencia: { type: "string" }, controle: { type: "boolean" },
  seed: { type: "string", default: "1" }, partidas: { type: "string", default: "80" },
  nos: { type: "string", default: "950" }, plies: { type: "string", default: "20" },
  modelos: { type: "boolean" },
  novos: { type: "boolean" }, "sem-apoio": { type: "boolean" }, "inverter-paredes": { type: "boolean" },
} });
const first = Number(values.seed), count = Number(values.partidas);
const nodes = Number(values.nos), limit = Number(values.plies);
if (!values.referencia || ![first, count, nodes, limit].every(n => Number.isSafeInteger(n) && n > 0))
  throw Error("Informe --referencia <bots.ts> e inteiros positivos.");
const reference: typeof chooseBotMove = (await import(pathToFileURL(resolve(values.referencia)).href)).chooseBotMove;

if (values.modelos && (values.novos || values["inverter-paredes"]))
  throw Error("Os modelos já definem tamanhos e paredes.");
const arenas = values.modelos ? distinctArenas() : [];

function setup(seed: number) {
  const pair = Math.floor((seed - 1) / 2);
  const group = pair % 5;
  const arena = arenas.length ? arenas[pair % arenas.length] : undefined;
  const sizes = arena?.sizes ?? (values.novos ? [[9,6],[6,4,7],[4,6,5,3],[7,5,4,6],[8,8,8,8]]
    : [[7,5],[5,6,4],[6,5,4,3],[8,6,5,4],[8,8,8,8]])[group];
  const walls = arena ? arena.walls.length > 0 : (group === 0 || group === 1 || group === 3) !== !!values["inverter-paredes"];
  const helper = values["sem-apoio"] ? null : seed % 2 ? "rook" : "knight";
  let s = Math.imul(seed, 2654435761);
  const random = (n: number) => Math.floor(((s = (Math.imul(s,1664525)+1013904223) >>> 0)/2**32)*n);
  const blocked = new Set(arena?.walls.map(p => p.join()));
  if (sizes.reduce((n, size) => n * size, 1) - blocked.size < 4) throw Error("Modelo sem espaço para o final.");
  const square = () => {
    let pos: number[];
    do pos = sizes.map(random); while (blocked.has(pos.join()));
    return pos;
  };
  for (let tries = 0; tries < 200; tries++) {
    const board = new Board({ dimensions: sizes.length, sizes, numPlayers: 2, turnOrder: [0,1], promotions: [null,null] });
    const [king, queen, second, defender] = [square(),square(),square(),square()];
    if (new Set([king,queen,second,defender].map(p => p.join())).size !== 4) continue;
    board.place(king, { player: 0, kind: "king" });
    board.place(queen, { player: 0, kind: "queen" });
    if (helper) board.place(second, { player: 0, kind: helper });
    board.place(defender, { player: 1, kind: "king" });
    if (arena) {
      for (const pos of arena.walls) board.place(pos, { kind: "wall", player: -1 });
    } else if (walls) {
      // Muro em uma fatia, com passagens. Desloque-o entre as partidas.
      const axis = random(sizes.length);
      const slice = 1 + random(sizes[axis]-2);
      const fill = (p: Position): void => {
        if (p.length === sizes.length) {
          if (!board.get(p) && random(3)) board.place(p, { kind: "wall", player: -1 });
          return;
        }
        if (p.length === axis) return fill([...p, slice]);
        for (let i = 0; i < sizes[p.length]; i++) fill([...p,i]);
      };
      fill([]);
      if (!board.hasWalls) continue;
    }
    if (isInCheck(board,0) || isInCheck(board,1)) continue;
    if (![king,queen,second].some(pos => board.hasLegalMoveFrom(pos))) continue;
    board.setCurrentPlayer(1);
    if (!board.hasLegalMoveFrom(defender)) continue;
    board.setCurrentPlayer(0);
    return { board, helper, walls, model: arena?.id };
  }
  throw Error("Sem posição na semente " + seed);
}

for (let seed = first; seed < first + count; seed++) {
  const { board, helper, walls, model } = setup(seed);
  const game: EngineGame = { board, rules: defaultRules(board.d), scores: [0,0], scoreLog: [], history: [],
    eliminated: [], lastMover: null, time: { flagged: [false,false] }, drawProposal: null, result: null };
  const trace = [];
  let ms = 0, proofs = 0;
  while (!game.result && trace.length < limit) {
    const attack = board.currentPlayer === 0;
    const pick = attack && !values.controle ? chooseBotMove : reference;
    const start = performance.now();
    const decision = pick({ ...game, board: board.snapshot() }, "mestre",
      { maxMs: Infinity, maxNodes: nodes, timed: true, random: () => 0 });
    if (attack) {
      ms += performance.now() - start;
      if (decision.forcedMateIn) proofs++;
    }
    if (!decision.move || decision.nodes > nodes) throw Error("Decisão inválida na semente " + seed);
    trace.push(decision.move);
    playBotMove(game, decision.move);
  }
  console.log(JSON.stringify({ seed, model, revision: model ? revision : undefined, sizes: board.sizes, walls, helper, nodes, limit, proofs, ms, trace,
    result: game.result?.type ?? "limite", winner: game.result && "winner" in game.result ? game.result.winner : null }));
}
