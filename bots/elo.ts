import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { createInterface } from "node:readline";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { isMainThread, parentPort, Worker, workerData } from "node:worker_threads";
import { Chess } from "chess.js";
import { BOT_LEVELS, chooseBotMove, isBotStyle, playBotMove, type NativeBotLevel, type BotMove, type BotOptions } from "../core/src/bots";
import { AndroidSearch } from "./elo-android";
import { defaultRules, standard2D, type EngineGame, type Position } from "../core/src/index";
import { fitRatings } from "./elo-fit";

const anchors = ["sf-prof1", "sf-elo"] as const;
const levels = Object.keys(BOT_LEVELS).filter(level => level !== "stockfish") as NativeBotLevel[];
interface Profile extends Pick<BotOptions, "maxNodes" | "maxMs" | "timed" | "style"> {
  level: NativeBotLevel;
}
interface Matrix {
  profiles: Record<string, Profile>;
  pairs: [string, string][];
}
const caps: Record<NativeBotLevel, number> = { aleatorio: 0, capturador: 120, tatico: 360, estrategista: 950, mestre: 950 };
const openings = [
  "e2e4 e7e5 g1f3 b8c6 f1b5 a7a6",
  "d2d4 d7d5 c2c4 e7e6 b1c3 g8f6",
  "e2e4 c7c5 g1f3 d7d6 d2d4 c5d4",
  "d2d4 g8f6 c2c4 g7g6 b1c3 f8g7",
  "e2e4 e7e6 d2d4 d7d5 b1c3 g8f6",
  "c2c4 e7e5 b1c3 g8f6 g2g3 d7d5",
  "d2d4 g8f6 c2c4 e7e6 b1c3 f8b4",
  "e2e4 c7c6 d2d4 d7d5 b1c3 d5e4",
];
const file = "abcdefgh";
const promotions = { q: "queen", r: "rook", b: "bishop", n: "knight" } as const;
const square = (pos: Position) => file[pos[1]] + (pos[0] + 1);
const position = (text: string) => [Number(text[1]) - 1, file.indexOf(text[0])];
function fromUci(uci: string): BotMove {
  return { from: position(uci.slice(0, 2)), to: position(uci.slice(2, 4)), promotionKind: promotions[uci[4] as keyof typeof promotions] };
}
function toUci(move: BotMove): string {
  const promotion = Object.entries(promotions).find(([, kind]) => kind === move.promotionKind)?.[0] ?? "";
  return square(move.from) + square(move.to) + promotion;
}

class Stockfish {
  readonly child: ChildProcessWithoutNullStreams;
  private pending?: { prefix: string; resolve: (line: string) => void; reject: (error: Error) => void };
  private failure?: Error;
  version = "";

  constructor(executable: string, private readonly anchorElo: number) {
    this.child = spawn(executable);
    this.child.stderr.on("data", (chunk) => process.stderr.write(chunk));
    this.child.on("error", (error) => this.fail(error));
    this.child.on("exit", (code) => this.fail(new Error("Stockfish encerrou com código " + code)));
    const lines = createInterface({ input: this.child.stdout });
    lines.on("line", (line) => {
      if (line.startsWith("id name ")) this.version = line.slice(8).trim();
      const pending = this.pending;
      if (pending && line.startsWith(pending.prefix)) {
        this.pending = undefined;
        pending.resolve(line);
      }
    });
  }

  private fail(error: Error) {
    this.failure = error;
    this.pending?.reject(error);
    this.pending = undefined;
  }

  private send(command: string) { this.child.stdin.write(command + "\n"); }

  private wait(command: string, prefix: string): Promise<string> {
    if (this.failure) return Promise.reject(this.failure);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending = undefined;
        reject(new Error("Stockfish sem resposta a " + command.split(" ")[0]));
      }, 15_000);
      this.pending = {
        prefix, resolve: (line) => { clearTimeout(timer); resolve(line); },
        reject: (error) => { clearTimeout(timer); reject(error); },
      };
      this.send(command);
    });
  }

  async init() {
    await this.wait("uci", "uciok");
    this.send("setoption name Threads value 1");
    this.send("setoption name Hash value 16");
  }

  async newGame() {
    this.send("ucinewgame");
    await this.wait("isready", "readyok");
  }

  async move(level: typeof anchors[number], moves: string[]): Promise<string> {
    this.send("setoption name UCI_LimitStrength value " + (level === "sf-elo"));
    if (level === "sf-elo") this.send("setoption name UCI_Elo value " + this.anchorElo);
    this.send("position startpos moves " + moves.join(" "));
    const reply = await this.wait(level === "sf-elo" ? "go nodes 12000" : "go depth 1", "bestmove ");
    return reply.split(" ")[1];
  }
}

interface Match {
  index: number;
  opening: number;
  white: string;
  black: string;
}
interface Result extends Match {
  score: number;
  reason: string;
  moves: number;
  search?: Record<string, { turns: number; depth: number; nodes: number; ms: number }>;
  pgn: string;
}
function seeded(seed: number) {
  return () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
}

async function play(
  match: Match, maxPlies: number, opening: string, fish: Stockfish | null,
  baseline: typeof chooseBotMove | null, limits?: [number, number], segment?: number, nodeLimits?: [number, number?],
  profiles?: Matrix["profiles"], android?: AndroidSearch,
): Promise<Result> {
  const referee = new Chess();
  const game: EngineGame = {
    board: standard2D(), rules: defaultRules(2), scores: [0, 0], eliminated: [], lastMover: null,
    time: { flagged: [false, false] }, result: null, history: [], scoreLog: [], drawProposal: null,
  };
  game.board.setPromotionOptions([Object.values(promotions), Object.values(promotions)]);
  const random = seeded(1729 + match.opening);
  const moves: string[] = [];
  const search: NonNullable<Result["search"]> = {};
  let score = 0.5;
  let reason = "limite";
  const apply = (uci: string) => {
    const { from, to, promotionKind } = fromUci(uci);
    referee.move({
      from: uci.slice(0, 2), to: uci.slice(2, 4),
      promotion: uci[4],
    });
    playBotMove(game, { from, to, promotionKind });
    moves.push(uci);
  };
  await fish?.newGame();
  for (const move of opening.split(/\s+/).filter(Boolean)) apply(move);
  const stopAt = segment ? moves.length + segment : maxPlies;
  while (moves.length < stopAt && !referee.isGameOver()) {
    const engine = referee.turn() === "w" ? match.white : match.black;
    let uci: string;
    if (engine === "sf-elo" || engine === "sf-prof1") {
      if (!fish) throw new Error("A partida exige Stockfish.");
      uci = await fish.move(engine, moves);
    } else {
      const profile = profiles?.[engine];
      const level = profile?.level ?? (engine === "estrategista-base" ? "estrategista" : engine as NativeBotLevel);
      const pick = engine === "estrategista-base" ? baseline : chooseBotMove;
      if (!pick) throw new Error("A partida exige o motor de referência.");
      const started = performance.now();
      const index = engine === "estrategista-base" ? 1 : 0;
      const budget = limits?.[index];
      const position = { ...game, board: game.board.snapshot() };
      const seed = profile ? Math.floor(random() * 2 ** 32) : 0;
      const options = profile ? { ...profile, maxMs: profile.maxMs ?? Infinity, random: seeded(seed) } :
        nodeLimits ? { maxNodes: nodeLimits[index], maxMs: Infinity, timed: true, random } :
          budget === undefined ? { maxNodes: caps[level], maxMs: Infinity, random } : { maxMs: budget, timed: true, random };
      const remote = android && profile?.maxMs !== undefined ? await android.move(position, level, profile, seed) : undefined;
      const decision = remote?.decision ?? pick(position, level, options);
      const stats = search[engine] ??= { turns: 0, depth: 0, nodes: 0, ms: 0 };
      stats.turns++;
      stats.depth += decision.depth;
      stats.nodes += decision.nodes;
      stats.ms += remote?.ms ?? performance.now() - started;
      if (!decision.move) throw new Error(engine + " sem lance na posição " + referee.fen());
      uci = toUci(decision.move);
    }
    try { apply(uci); }
    catch (error) {
      throw new Error(engine + " enviou lance incompatível com o clássico: " + uci + " após " + moves.join(" "), { cause: error });
    }
  }
  if (referee.isCheckmate()) {
    score = referee.turn() === "w" ? 0 : 1;
    reason = "mate";
  } else if (referee.isDraw()) reason = "empate";
  referee.setHeader("Event", "Medição Elo local");
  referee.setHeader("White", match.white);
  referee.setHeader("Black", match.black);
  referee.setHeader("Result", (profiles || limits || nodeLimits) && reason === "limite" ? "*" :
    score === 1 ? "1-0" : score === 0 ? "0-1" : "1/2-1/2");
  return { ...match, score, reason, moves: moves.length, ...(profiles || limits || nodeLimits ? { search } : {}), pgn: referee.pgn() };
}

async function runWorker() {
  const { executable, maxPlies, matches, compare, limits, book, segment, calibrate, nodeLimits, anchorElo, profiles, androidUrl } = workerData as {
    executable: string; anchorElo: number; maxPlies: number; matches: Match[]; compare?: string;
    limits?: [number, number]; book: string[]; segment?: number; calibrate: boolean; nodeLimits?: [number, number?];
    profiles?: Matrix["profiles"]; androidUrl?: string;
  };
  const fish = matches.some(match => anchors.some(anchor => match.white === anchor || match.black === anchor))
    ? new Stockfish(executable, anchorElo) : null;
  let android: AndroidSearch | undefined;
  try {
    await fish?.init();
    if (androidUrl && matches.some(match => [match.white, match.black].some(name => profiles?.[name]?.maxMs !== undefined))) {
      android = await AndroidSearch.connect(androidUrl);
    }
    const baseline = compare ? (await import(compare)).chooseBotMove as typeof chooseBotMove : chooseBotMove;
    for (const match of matches) parentPort!.postMessage({
      result: await play(match, maxPlies, book[match.opening], fish, baseline, limits, segment, nodeLimits, profiles, android),
    });
    if (fish) parentPort!.postMessage({ engine: fish.version });
  } finally {
    android?.close();
    fish?.child.kill();
  }
}

async function main() {
  const { values } = parseArgs({ options: {
    stockfish: { type: "string", default: process.env.STOCKFISH ?? "stockfish" },
    matriz: { type: "string" },
    android: { type: "string" },
    referencia: { type: "string", default: "1320" },
    aberturas: { type: "string", default: "3" },
    comparar: { type: "string" },
    tempos: { type: "string" },
    nos: { type: "string" },
    "calibrar-tempos": { type: "boolean" },
    livro: { type: "string" },
    trecho: { type: "string" },
    plies: { type: "string", default: "140" },
    workers: { type: "string", default: "6" },
    json: { type: "string" },
    pgn: { type: "string" },
  } });
  const book: string[] = values.livro ? JSON.parse(readFileSync(values.livro, "utf8")) : openings;
  const limits = values.tempos?.split(",").map((seconds) => Number(seconds) * 1000);
  if (limits && (limits.length !== 2 || limits.some((limit) => !Number.isFinite(limit) || limit < 1))) {
    throw new Error("Informe dois orçamentos positivos em segundos para --tempos.");
  }
  const nodeLimits = values.nos?.split(",").map(Number);
  const calibrate = values["calibrar-tempos"] === true;
  if (nodeLimits && (limits || nodeLimits.length > 2 || (!calibrate && nodeLimits.length !== 2) ||
      nodeLimits.some((n) => !Number.isSafeInteger(n) || n < 1))) {
    throw new Error("Use --nos com dois limites inteiros positivos, ou um só para calibrar. Use --tempos para medir por duração.");
  }
  const segment = values.trecho === undefined ? undefined : Number(values.trecho);
  if (segment !== undefined && (!Number.isInteger(segment) || segment < 1)) {
    throw new Error("Informe quantos meios-lances jogar após a posição inicial em --trecho.");
  }
  if (calibrate && ((!limits && !nodeLimits) || segment !== undefined)) {
    throw new Error("Use --calibrar-tempos com --tempos ou --nos e partidas completas.");
  }
  const count = Number(values.aberturas);
  const maxPlies = Number(values.plies);
  const anchorElo = Number(values.referencia);
  if (!Number.isInteger(anchorElo) || anchorElo < 1320 || anchorElo > 3190) {
    throw new Error("Escolha uma referência UCI de Stockfish entre 1320 e 3190.");
  }
  const workers = Number(values.workers);
  if (!Number.isInteger(count) || count < 1 || count > book.length ||
      !Number.isInteger(maxPlies) || maxPlies < 8 || !Number.isInteger(workers) || workers < 1 || workers > 16) {
    throw new Error(`Use 1–${book.length} aberturas, ao menos 8 meios-lances e 1–16 workers.`);
  }
  const compare = values.comparar ? pathToFileURL(resolve(values.comparar)).href : undefined;
  const matrix: Matrix | undefined = values.matriz ? JSON.parse(readFileSync(values.matriz, "utf8")) : undefined;
  if ((matrix && (compare || limits || nodeLimits || calibrate || segment)) || (values.android && !matrix)) {
    throw new Error("Use --android com --matriz. A matriz substitui as demais opções de confronto.");
  }
  const pairs: Matrix["pairs"] = [];
  if (matrix) {
    pairs.push(...matrix.pairs);
    if (!pairs.length || pairs.some(pair => pair.length !== 2 || pair[0] === pair[1] ||
        pair.some(name => !anchors.some(anchor => anchor === name) && !Object.hasOwn(matrix.profiles, name))) ||
        Object.keys(matrix.profiles).some(name => anchors.some(anchor => name === anchor) || name === "estrategista-base") ||
        Object.values(matrix.profiles).some(profile => !levels.some(level => level === profile.level) ||
          (profile.maxNodes !== undefined && (!Number.isInteger(profile.maxNodes) || profile.maxNodes < 0)) ||
          (profile.maxMs !== undefined && (!Number.isFinite(profile.maxMs) || profile.maxMs < 1)) ||
          (profile.timed !== undefined && typeof profile.timed !== "boolean") ||
          (profile.style !== undefined && !isBotStyle(profile.style)))) {
      throw new Error("Confira os participantes e níveis da matriz.");
    }
  } else if (calibrate) {
    pairs.push(["estrategista", "sf-elo"]);
    if (!nodeLimits || nodeLimits.length === 2) pairs.push(["estrategista-base", "sf-elo"]);
  } else if (compare || limits || nodeLimits) {
    pairs.push(["estrategista", "estrategista-base"]);
  } else {
    for (let i = 0; i < levels.length; i++) {
      for (const opponent of levels.slice(i + 1)) pairs.push([levels[i], opponent]);
      pairs.push([levels[i], "sf-prof1"]);
    }
    pairs.push(["sf-prof1", "sf-elo"], ["tatico", "sf-elo"], ["estrategista", "sf-elo"]);
  }
  const matches: Match[] = [];
  for (let opening = 0; opening < count; opening++) {
    for (const [a, b] of pairs) {
      matches.push({ index: matches.length, opening, white: a, black: b });
      matches.push({ index: matches.length, opening, white: b, black: a });
    }
  }
  const results: Result[] = [];
  let engine = "";
  const slots = Math.min(workers, matches.length);
  const pool = Array.from({ length: slots }, (_, i) => new Worker(new URL(import.meta.url), {
    workerData: { executable: values.stockfish, anchorElo, compare, maxPlies, limits, book, segment, calibrate, nodeLimits,
      profiles: matrix?.profiles, androidUrl: values.android,
      matches: matches.filter((_, index) => index % slots === i) },
  }));
  try {
    await Promise.all(pool.map((worker) => new Promise<void>((resolve, reject) => {
      worker.on("message", (message: { result?: Result; engine?: string }) => {
        if (message.engine) engine = message.engine;
        if (!message.result) return;
        const result = message.result;
        results.push(result);
        process.stderr.write(`${results.length}/${matches.length} · ${result.white} × ${result.black} · ${result.score} · ${result.reason}\n`);
      });
      worker.on("error", reject);
      worker.on("exit", (code) => code === 0 ? resolve() : reject(new Error("Worker encerrou: " + code)));
    })));
  } finally {
    await Promise.all(pool.map((worker) => worker.terminate()));
  }
  results.sort((a, b) => a.index - b.index);
  const completed = matrix || limits || nodeLimits ? results.filter((result) => result.reason !== "limite") : results;
  const report = {
    engine: engine || "Estrategista A/B", openings: count, maxPlies,
    ...(matrix ? { profiles: matrix.profiles, book: book.slice(0, count), android: Boolean(values.android), completedGames: completed.length } :
      limits || nodeLimits ? { limitsMs: limits, nodeLimits, segment, completedGames: completed.length } : { caps }),
    games: results.length, drawsAtLimit: results.filter((result) => result.reason === "limite").length,
    ...(!calibrate && (compare || limits || nodeLimits) ? {
      pointsCurrent: completed.reduce((sum, game) => sum + (game.white === "estrategista" ? game.score : 1 - game.score), 0),
    } : {
      anchorElo,
      ratings: fitRatings(completed, "sf-elo", anchorElo),
      ...(calibrate || matrix ? { ratingsAtLimitAsDraw: fitRatings(results, "sf-elo", anchorElo) } : {}),
    }),
    matches: results.map(({ pgn: _, ...result }) => result),
  };
  const json = JSON.stringify(report, null, 2) + "\n";
  if (values.json) writeFileSync(values.json, json);
  if (values.pgn) writeFileSync(values.pgn, results.map((result) => result.pgn).join("\n\n") + "\n");
  process.stdout.write(json);
}

if (isMainThread) await main();
else await runWorker();
