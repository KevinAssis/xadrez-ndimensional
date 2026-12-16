import { Ponder, forecast, forecastKey, type Forecast } from "../ponder";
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

it("antecipa respostas distintas sem alterar a partida e rejeita posições divergentes", () => {
  const game = setup();
  const position = { ...game, board: game.board.snapshot() };
  const before = JSON.stringify(position);
  const request = { position, player: 1, level: "mestre" as const, ms: 5000, maxNodes: 500 };
  const first = forecast({ ...request, rank: 0 })!;
  const second = forecast({ ...request, rank: 1 })!;
  expect(first.key).not.toBe(second.key);
  expect(JSON.stringify(position)).toBe(before);
  const pool = new Ponder(1, 500, (_, done) => {
    receive = done;
    return () => stopped++;
  });
  let stopped = 0;
  let receive!: (result: Forecast) => void;
  pool.start(request);
  pool.start(request);
  receive(first);
  expect(stopped).toBe(1);
  expect(pool.consume(position)).toBeUndefined();
  pool.start(request);
  pool.clear();
  receive(first);
  const opponent = chooseBotMove(position, "tatico", { maxMs: Infinity, maxNodes: 240, random: () => 0 });
  playBotMove(game, opponent.move!);
  const after = { ...game, board: game.board.snapshot() };
  expect(first.key).toBe(forecastKey(after));
  expect(pool.consume(after)).toBeUndefined();
  const memory = new BotMemory();
  memory.absorb(first.memory);
  expect(pick(game, { memory }).reused!.hints).toBeGreaterThan(0);
});

it("conserva uma previsão durante dois turnos na ordem personalizada", () => {
  const board = new Board({ dimensions: 2, sizes: [8, 8], numPlayers: 3,
    turnOrder: [0, 2, 1], promotions: [null, null, null] });
  [[0,0],[7,7],[0,7]].forEach((pos, player) => board.place(pos, { player, kind: "king" }));
  board.place([1,1], { player: 0, kind: "rook" });
  const game = setup(board);
  const position = () => ({ ...game, board: board.snapshot() });
  const request = { position: position(), player: 1, level: "mestre" as const, ms: 5000, maxNodes: 200 };
  const prediction = forecast({ ...request, rank: 0 })!;
  expect(prediction.turns).toBe(2);
  let receive!: (result: Forecast) => void;
  const pool = new Ponder(1, 500, (_, done) => {
    receive = done;
    return () => {};
  });
  for (const turn of [0, 2]) {
    expect(board.currentPlayer).toBe(turn);
    pool.start({ ...request, position: position() });
    if (turn === 0) receive(prediction);
    const opponent = chooseBotMove(position(), "tatico", { maxMs: Infinity, maxNodes: 240, random: () => 0 });
    playBotMove(game, opponent.move!);
  }
  expect(pool.consume(position())).toBe(prediction);
  expect(pool.consume(position())).toBeUndefined();
  expect(forecast({ ...request, rank: 0, position: position() })).toBeUndefined();
});

it("isola edições de paredes em ramos irmãos e no tabuleiro de origem", () => {
  const board = standard2D();
  const wall = { kind: "wall", player: -1 } as const;
  board.place([2, 2], wall);
  const snapshot = board.snapshot();
  const left = board.forkPosition();
  const right = board.forkPosition();
  const child = left.forkPosition();
  left.take([2, 2]);
  right.place([2, 3], wall);
  board.take([2, 2]);
  board.place([2, 4], wall);
  expect(left.hasWalls).toBe(false);
  expect(board.wallKeys()).toEqual(["2_4"]);
  expect(right.wallKeys()).toEqual(["2_2", "2_3"]);
  expect(child.snapshot()).toEqual(snapshot);
  expect(child.get([2, 2])).toMatchObject(wall);
  expect([...right.iterPieces(-1)]).toHaveLength(2);
  expect([...right.iterPieces("players")]).toHaveLength(32);
  expect([...right.iterPieces()]).toHaveLength(34);
  expect(Board.fromSnapshot(right.snapshot()).searchKey()).toBe(right.searchKey());
  expect(child.dynamicSearchKey()).toBe(right.dynamicSearchKey());
  expect(child.searchKey()).not.toBe(right.searchKey());
});

it("reaproveita a busca com muitas paredes e invalida a memória ao abrir uma passagem", () => {
  const board = new Board({ dimensions: 3, sizes: [10, 10, 10], numPlayers: 2,
    promotions: [null, null], turnOrder: [0, 1] });
  for (let x = 2; x < 10; x++) for (let y = 0; y < 10; y++) for (let z = 0; z < 10; z++)
    board.place([x, y, z], { kind: "wall", player: -1 });
  board.place([0, 0, 0], { kind: "king", player: 0 });
  board.place([0, 9, 9], { kind: "king", player: 1 });
  board.place([1, 0, 1], { kind: "rook", player: 0 });
  const game = setup(board);
  const memory = new BotMemory();
  const initial = pick(game, { memory });
  expect(pick(game, { memory }).reused!.hints).toBeGreaterThan(0);
  board.take([2, 0, 1]);
  expect(pick(game, { memory }).reused).toEqual({ hints: 0, scores: 0 });
  expect(initial.move).toBeTruthy();
});
