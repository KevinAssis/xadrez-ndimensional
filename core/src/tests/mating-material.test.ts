import { expect, it } from "vitest";
import { Board, checkEnd, defaultRules, pieceAttacks, resolveGame, type EngineGame, type PieceKind } from "../index";
import { chooseBotMove, playBotMove } from "../bots";
import { kingNeighbors, legalMovesFor } from "../moves";
import { queenSiege } from "../strategy";

function setup(d: number, players = 2, duckChess = false): EngineGame {
  const order = Array.from({ length: players }, (_, i) => i);
  const board = new Board({
    dimensions: d, sizes: Array(d).fill(6), numPlayers: players, duckChess,
    promotions: order.map(() => null), turnOrder: order,
  });
  return { board, rules: defaultRules(d), scores: order.map(() => 0), eliminated: [],
    history: [], lastMover: null, result: null, drawProposal: null,
    time: { flagged: order.map(() => false) }, scoreLog: [] };
}

const mates: [number, PieceKind, string[]][] = [
  [2, "rook", ["02"]], [2, "bishop", ["10", "11"]], [2, "knight", ["21", "22"]],
  [3, "rook", ["010", "011"]], [3, "bishop", ["100", "110"]], [3, "knight", ["210", "211"]],
  [3, "unicorn", ["100", "101", "110", "111"]],
  [4, "rook", ["0100", "0110", "0021"]], [4, "unicorn", ["1000", "1111", "0222"]],
  [4, "bishop", ["1000", "0100", "1100", "1010"]], [4, "knight", ["2100", "0200", "2010", "2110"]],
  [4, "balloon", ["1000", "1001", "1010", "1011", "1100", "1101", "1110", "1111"]],
];
for (const d of [2, 3, 4]) {
  mates.push([d, "queen", ["1".padEnd(d, "0")]], [d, "amazon", ["1".padEnd(d, "0")]]);
}

it.each(mates)("confirma o mate mínimo em %iD com %s", (d, kind, squares) => {
  const game = setup(d);
  const board = game.board;
  board.place(Array(d).fill(0), { player: 1, kind: "king" });
  board.place([2, ...Array(d - 1).fill(0)], { player: 0, kind: "king" });
  board.setCurrentPlayer(1);
  const positions = squares.map(s => Array.from(s, Number));
  for (const pos of positions) board.place(pos, { kind, player: 0 });
  expect(checkEnd(game)).toBeNull();
  expect(resolveGame(game)).toMatchObject({ type: "checkmate", winner: 0 });
  const reduced = setup(d);
  reduced.board = board.forkPosition();
  reduced.board.take(positions[0]);
  expect(checkEnd(reduced)).toMatchObject({ type: "draw", reason: "material" });
});

it("deixa pelo menos duas fugas na face 4D se a dama não estiver adjacente", () => {
  // O eixo 0 separa os reis por pelo menos dois passos. Em cada um dos
  // outros eixos, oriente um passo para dentro. Ignore bloqueios, dando à
  // dama a maior cobertura possível. Ver a redução em docs/mates-minimos.md.
  const { board } = setup(4);
  const king = [2, 2, 2, 2];
  const face = Array.from({ length: 7 }, (_, i) =>
    king.map((x, a) => a === 0 ? x : x + (((i + 1) >> (a - 1)) & 1)));
  let minimum = Infinity;
  for (let n = 0; n < 6 ** 4; n++) {
    const queen = king.map((_, i) => Math.floor(n / 6 ** i) % 6);
    if (queen.every((x, i) => Math.abs(x - king[i]) <= 1)) continue;
    const escapes = face.filter(to => !pieceAttacks(board, { player: 0, kind: "queen" }, queen, to));
    minimum = Math.min(minimum, escapes.length);
  }
  expect(minimum).toBe(2);
});

it("sempre permite fuga no interior 4D contra uma dama adjacente protegida", () => {
  const { board } = setup(4);
  const defender = [2, 2, 2, 2];
  board.place(defender, { player: 1, kind: "king" });
  board.setCurrentPlayer(1);
  const neighbors = kingNeighbors(board, defender);
  expect(neighbors).toHaveLength(80);
  for (const queen of neighbors) {
    board.place(queen, { player: 0, kind: "queen" });
    for (const support of kingNeighbors(board, queen)) {
      if (support.every((x, i) => Math.abs(x - defender[i]) <= 1)) continue;
      board.place(support, { player: 0, kind: "king" });
      expect(legalMovesFor(board, defender, "first")).not.toHaveLength(0);
      board.take(support);
    }
    board.take(queen);
  }
});

it("identifica uma fuga que impede chegar à borda a tempo do mate em três", () => {
  const { board } = setup(4);
  const king = [1, 1, 1, 1];
  const from = [5, 5, 5, 4];
  board.place(king, { player: 1, kind: "king" });
  board.place([4, 0, 0, 0], { player: 0, kind: "king" });
  board.place(from, { player: 0, kind: "queen" });
  const assess = queenSiege(board, 0, king, true)!;
  const cases = new Set<boolean>();
  for (const move of board.legalMoves(from)) {
    const plan = assess(move, board.get(from)!)!;
    if (!plan.escapes) continue;
    const next = board.forkPosition();
    next.applyGeneratedMove(move);
    next.setCurrentPlayer(1);
    const replies = next.legalMoves(king);
    expect(plan.escapes).toBe(replies.length);
    const reachesInterior = replies.some(r => r.to.every(x => x >= 2 && x <= 3));
    expect(plan.deepEscape).toBe(reachesInterior);
    cases.add(reachesInterior);
  }
  expect(cases.size).toBe(2);
});

it("mantém o jogo com bispos de cores opostas, mas encerra se todos cobrem a mesma cor", () => {
  const g = setup(2);
  g.board.place([0, 0], { kind: "king", player: 0 });
  g.board.place([5, 5], { kind: "king", player: 1 });
  g.board.place([0, 2], { kind: "bishop", player: 0 });
  g.board.place([5, 2], { kind: "bishop", player: 1 });
  expect(checkEnd(g)).toBeNull();
  g.board.take([5, 2]);
  g.board.place([5, 3], { kind: "bishop", player: 1 });
  expect(checkEnd(g)?.type).toBe("draw");
});

it.each([2, 3, 4])("não deduz empate por material com paredes, peões, Pato ou pontos em %iD", d => {
  for (const mode of ["wall", "pawn", "duck", "score"]) {
    const g = setup(d, 2, mode === "duck");
    g.board.place(Array(d).fill(0), { kind: "king", player: 0 });
    g.board.place(Array(d).fill(5), { kind: "king", player: 1 });
    if (mode === "score") g.rules.victory = "score";
    if (mode === "pawn") g.board.place(Array(d).fill(1), { kind: "pawn", player: 0 });
    if (mode === "wall") {
      g.board.place(Array(d).fill(2), { kind: "wall", player: -1 });
      g.board.place(Array(d).fill(3), { kind: "knight", player: 0 });
    }
    expect(checkEnd(g)).toBeNull();
  }
});

it.each([false, true])("só encerra o multijogador quando restam apenas reis, times %s", teams => {
  const g = setup(4, 4);
  if (teams) g.board.setTeams([0, 1, 0, 1]);
  g.board.turnOrder.forEach((player, i) => g.board.place([5 * (i % 2), i < 2 ? 0 : 5, 0, 0], { kind: "king", player }));
  g.board.place([2, 2, 2, 2], { kind: "rook", player: 2 });
  expect(checkEnd(g)).toBeNull();
  g.board.take([2, 2, 2, 2]);
  expect(checkEnd(g)).toMatchObject({ type: "draw", reason: "material" });
});

it.each(["capturador", "tatico", "estrategista", "mestre"] as const)(
  "%s recusa a troca com igualdade ou vantagem e salva o empate contra a dama", level => {
    for (const d of [2, 3, 4]) {
      for (const victim of ["knight", "queen"] as const) {
        const game = setup(d);
        const pos = (a: number, b: number) => [a, b, 0, 0].slice(0, d);
        game.board.place(pos(0, 0), { kind: "king", player: 0 });
        game.board.place(pos(5, 5), { kind: "king", player: 1 });
        game.board.place(pos(1, 2), { kind: d === 2 ? "bishop" : "rook", player: 0 });
        game.board.place(pos(3, d === 2 ? 4 : 2), { kind: victim, player: 1 });
        const { move } = chooseBotMove({ ...game, board: game.board.snapshot() }, level,
          { maxMs: Infinity, maxNodes: 950, random: () => 0 });
        playBotMove(game, move!);
        if (victim === "queen") expect(game.result).toMatchObject({ type: "draw", reason: "material" });
        else expect(game.result).toBeNull();
      }
    }
  },
);

it.each([120, 950])("preserva o último peão do time na posição 5201 com %i nós", maxNodes => {
  const game = setup(4, 4);
  const board = game.board;
  board.setTeams([0, 1, 0, 1]);
  board.setPromotions([5, 0, 5, 0].map(value => ({ axis: 0, value })));
  board.setCurrentPlayer(2);
  board.place([2, 1, 0, 0], { kind: "king", player: 0 });
  board.place([4, 0, 0, 1], { kind: "king", player: 1 });
  board.place([2, 4, 1, 1], { kind: "king", player: 2 });
  board.place([5, 4, 1, 0], { kind: "king", player: 3 });
  const pawn = [3, 5, 1, 1];
  board.place(pawn, { kind: "pawn", player: 2 });
  const snapshot = board.snapshot();
  snapshot.pawnMeta["3_5_1_1"].firstMoveUsed = true;
  const { move } = chooseBotMove({ ...game, board: snapshot }, "mestre",
    { timed: true, maxMs: Infinity, maxNodes, random: () => 0 });
  expect(move?.from).toEqual([2, 4, 1, 1]);
  playBotMove(game, { from: pawn, to: [4, 5, 1, 1] });
  playBotMove(game, { from: [5, 4, 1, 0], to: [4, 5, 1, 1] });
  expect(game.result).toMatchObject({ type: "draw", reason: "material" });
  expect(game.history.at(-1)).toMatchObject({ type: "draw", reason: "material" });
});

it("desconta o bloqueio do rei atacante e libera o raio ao mover o rei em 4D", () => {
  const { board } = setup(4);
  const own = [1, 1, 1, 1], queen = [0, 0, 0, 0], enemy = [4, 4, 4, 4];
  board.place(own, { player: 0, kind: "king" });
  board.place(queen, { player: 0, kind: "queen" });
  board.place(enemy, { player: 1, kind: "king" });
  const assess = queenSiege(board, 0, enemy, true)!;
  const checks = new Set<boolean>();
  for (const move of board.legalMoves(own)) {
    const plan = assess(move, board.get(own)!)!;
    const next = board.forkPosition();
    next.applyGeneratedMove(move);
    next.setCurrentPlayer(1);
    const check = pieceAttacks(next, next.get(queen)!, queen, enemy);
    checks.add(check);
    expect(plan.priority - 2 * plan.firstPlyBonus).toBeCloseTo(check ? 30 : 0);
    expect(plan.escapes).toBe(next.legalMoves(enemy).length);
  }
  expect(checks.size).toBe(2);
});

it("mede as fugas do rei em 8⁴ para o modelo também quando a prova está desligada", () => {
  const board = new Board({ dimensions: 4, sizes: [8,8,8,8], numPlayers: 2,
    promotions: [null,null], turnOrder: [0,1] });
  const king = [2,1,3,3], queen = [1,5,3,3], enemy = [0,1,3,3];
  board.place(king, { player: 0, kind: "king" });
  board.place(queen, { player: 0, kind: "queen" });
  board.place(enemy, { player: 1, kind: "king" });
  const move = board.legalMoves(queen).find(m => m.to.join() === "1,2,3,3")!;
  const measure = (force: boolean) =>
    queenSiege(board, 0, enemy, force, undefined, true)!(move, board.get(queen)!)!;
  const stats = measure(false).stats!;
  expect(measure(true).stats).toEqual(stats);
  expect(measure(false).matePlan).toBeUndefined();
  board.applyGeneratedMove(move);
  board.setCurrentPlayer(1);
  const replies = board.legalMoves(enemy);
  expect(replies.length).toBeGreaterThan(0);
  expect(stats).toEqual([replies.length, 0, 0, 0, 0, 0, 0, 1]);
});
