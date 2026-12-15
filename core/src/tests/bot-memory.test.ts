import { expect, it } from "vitest";
import { BotMemory, chooseBotMove, playBotMove, type BotOptions } from "../bots";
import { Board, defaultRules, standard2D, type EngineGame } from "../index";

function setup(board = standard2D()): EngineGame {
  return { board, history: [], time: { flagged: board.turnOrder.map(() => false) },
    rules: defaultRules(board.d), lastMover: null, eliminated: [], result: null, drawProposal: null,
    scoreLog: [], scores: board.turnOrder.map(() => 0) };
}

function pick(game: EngineGame, options: BotOptions) {
  return chooseBotMove({ ...game, board: game.board.snapshot() }, "mestre",
    { maxMs: Infinity, maxNodes: 950, random: () => 0, ...options });
}

it("recupera a subárvore da resposta real e economiza nós até a mesma profundidade", () => {
  const game = setup();
  const memory = new BotMemory();
  const start = pick(game, { memory, maxNodes: 7000 });
  expect(start.reused).toEqual({ hints: 0, scores: 0 });
  playBotMove(game, start.move!);
  playBotMove(game, { from: [7, 1], to: [5, 2] });
  const cold: number[] = [], warm: number[] = [];
  const reference = pick(game, { onDepth: (d,n) => cold[d] = n });
  const continued = pick(game, { memory, onDepth: (d,n) => warm[d] = n });
  expect(continued.reused!.scores).toBeGreaterThan(0);
  expect(continued.move).toEqual(reference.move);
  expect(warm[3]).toBeLessThan(cold[3]);
  expect(continued.nodes).toBeLessThanOrEqual(950);
});

it("separa perfis e direitos especiais e respeita o desligamento", () => {
  const game = setup();
  const memory = new BotMemory();
  pick(game, { memory });
  expect(pick(game, { memory }).reused!.scores).toBeGreaterThan(0);
  const empty = { hints: 0, scores: 0 };
  expect(pick(game, { memory, style: "defensivo" }).reused).toEqual(empty);
  game.board = Board.fromSnapshot({ ...game.board.snapshot(), kingMoved: [0] });
  expect(pick(game, { memory, style: "defensivo" }).reused).toEqual(empty);
  expect(pick(game, {}).reused).toBeUndefined();
  expect(pick(setup(standard2D(true)), { memory, maxNodes: 10 }).reused).toBeUndefined();
});

it("mantém só recomendações nas equipes e limita o número de entradas", () => {
  const memory = new BotMemory();
  const table = memory.begin("teste");
  for (let i = 0; i < 5000; i++) table.remember(String(i), "lance");
  expect(memory.size).toBe(4096);
  const board = new Board({ dimensions: 2, sizes: [6, 6], numPlayers: 4,
    turnOrder: [0,1,2,3], teams: [0,1,0,1], promotions: [null,null,null,null] });
  [[0,0],[5,5],[0,5],[5,0]].forEach((pos, player) => board.place(pos, { player, kind: "king" }));
  board.place([1,1], { player: 0, kind: "knight" });
  const game = setup(board);
  pick(game, { memory });
  const second = pick(game, { memory });
  expect(second.reused!.scores).toBe(0);
  expect(second.reused!.hints).toBeGreaterThan(0);
});
