import { expect, it } from "vitest";
import { Board, defaultRules, standard2D, type EngineGame } from "../index";
import { newTimeState } from "../time";
import { chooseBotMove, playBotMove } from "../bots";
import { Continuous, type AnalysisStats, type HostedGame } from "../continuous";
import { forecast, type Forecast, type ForecastRequest } from "../ponder";

function start(board = standard2D()) {
  const game: EngineGame = { board, history: [], rules: defaultRules(2), scores: board.turnOrder.map(() => 0),
    time: newTimeState({kind: "none"}, board.numPlayers), lastMover: null, eliminated: [],
    scoreLog: [], result: null, drawProposal: null };
  const view = (): HostedGame => ({ ...game, id: "j", board: board.snapshot(), status: "active",
    time: newTimeState({ kind: "none" }, board.numPlayers),
    players: board.turnOrder.map(() => ({ userId: "dono", botLevel: "mestre", botNodeLimit: 500 })) });
  return { game, view };
}

function pool(limit: number) {
  const jobs: { request: ForecastRequest; done(result?: Forecast): void; stopped: boolean }[] = [];
  let state!: AnalysisStats;
  const group = new Continuous("dono", limit, (request, done) => {
    const job = { request, done, stopped: false };
    jobs.push(job);
    return () => { job.stopped = true; };
  }, s => state = s);
  return { jobs, group, state: () => state };
}

it("distribui as hipóteses, reserva a busca oficial e ignora resultados cancelados", () => {
  const { group, jobs, state } = pool(5);
  const { view } = start();
  group.observe(view());
  expect(jobs.map(j => j.request.rank)).toEqual([0,1,2,3,4]);
  group.official(true);
  expect(jobs[4].stopped).toBe(true);
  jobs[4].done();
  expect(state().running).toBe(4);
  group.official(false);
  expect(state().running).toBe(5);
  jobs[1].done();
  expect(jobs.length).toBe(7);
  group.close();
  jobs[0].done();
  expect(state().running).toBe(0);
  expect(jobs.every(j => j.stopped)).toBe(true);
});

it("mantém a previsão confirmada por dois adversários, retomando a memória intermediária", () => {
  const board = new Board({ dimensions: 2, sizes: [8,8], numPlayers: 3, turnOrder: [0,2,1],
    promotions: [null,null,null] });
  [[0,0],[7,7],[0,7]].forEach((pos,player) => board.place(pos, { kind: "king", player }));
  board.place([1,1], { player: 0, kind: "rook" });
  const { view, game } = start(board);
  const { group, jobs, state } = pool(2);
  group.observe(view());
  expect(jobs.map(j => j.request.player)).toEqual([2,1]);
  const predicted = forecast({ ...jobs[1].request, ms: 5000 })!;
  jobs[1].done(predicted);
  for (let i = 0; i < 2; i++) {
    playBotMove(game, chooseBotMove(view(), "tatico", { maxMs: Infinity, maxNodes: 240, random: () => 0 }).move!);
    group.observe(view());
    expect(state().ready).toBe(1);
    if (i === 0) expect(jobs.some(j => j.request.previous?.key === predicted.key)).toBe(true);
  }
  expect(group.take(view(), 1)).toBe(predicted.memory);
  expect(group.take(view(), 1)).toBeUndefined();
  expect(state().hits).toBe(1);
  group.close();
});

it("descarta os ramos errados e não agenda vagas de outra conta, eliminadas ou do Pato", () => {
  const { group, jobs, state } = pool(2);
  const { view, game } = start();
  group.observe(view());
  jobs[0].done(forecast({ ...jobs[0].request, ms: 5000 }));
  expect(state().ready).toBe(1);
  playBotMove(game, { from: [1,0], to: [2,0] });
  group.observe(view());
  expect(state().ready).toBe(0);
  const other = view();
  other.players[0].userId = "outro";
  group.observe(other);
  expect(state().slots).toBe(0);
  group.observe({ ...view(), eliminated: [0] });
  expect(state().running).toBe(0);
  group.observe(start(standard2D(true)).view());
  expect(state().running).toBe(0);
});

it("uma leitura atrasada do servidor não reativa uma partida removida", async () => {
  const { group, jobs } = pool(2);
  const { view } = start();
  let finish!: (g: HostedGame) => void;
  group.sync([["j","1"]], () => new Promise(resolve => { finish = resolve; }));
  group.sync([], async () => view());
  finish(view());
  await Promise.resolve();
  expect(jobs.length).toBe(0);
});
