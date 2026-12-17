import { expect, it } from "vitest";
import { BOT_STYLES, isBotStyle, chooseBotMove, playBotMove } from "../bots";
import { Board, defaultRules, isInCheck, isSquareAttacked, standard2D, type EngineGame } from "../index";

it("distingue direitos especiais e reconhece posições equivalentes na busca", () => {
  const board = standard2D();
  const snapshot = board.snapshot();
  const reordered = Board.fromSnapshot({ ...snapshot, cells: Object.fromEntries(Object.entries(snapshot.cells).reverse()) });
  expect(reordered.searchKey()).toBe(board.searchKey());
  const rook = snapshot.cells["0_0"].id!;
  expect(Board.fromSnapshot({ ...snapshot, movedRooks: [rook] }).searchKey()).not.toBe(board.searchKey());
  expect(Board.fromSnapshot({ ...snapshot, kingMoved: [0] }).searchKey()).not.toBe(board.searchKey());
  const fork = board.forkPosition();
  fork.move([1, 4], [3, 4]);
  const advanced = fork.snapshot();
  expect(Board.fromSnapshot({ ...advanced, enPassant: null }).searchKey()).not.toBe(fork.searchKey());
  expect(Board.fromSnapshot({ ...advanced, jokerPatterns: [null, "rook"] }).searchKey()).not.toBe(fork.searchKey());
});

function state(board: Board): EngineGame {
  return {
    board,
    rules: defaultRules(board.d),
    scores: Array(board.numPlayers).fill(0),
    eliminated: [],
    lastMover: null,
    time: { flagged: Array(board.numPlayers).fill(false) },
    result: null,
    history: [],
    scoreLog: [],
    drawProposal: null,
  };
}

it("inclui en passant e promoção sem captura nos lances táticos", () => {
  const game = state(standard2D());
  playBotMove(game, { from: [1, 4], to: [3, 4] });
  playBotMove(game, { from: [6, 0], to: [5, 0] });
  playBotMove(game, { from: [3, 4], to: [4, 4] });
  playBotMove(game, { from: [6, 3], to: [4, 3] });
  const moves = game.board.legalMoves([4, 4], true);
  expect(moves.map((move) => move.to)).toEqual([[5, 3]]);
  expect(moves[0].enPassant?.capturedAt).toEqual([4, 3]);

  const board = standard2D();
  board.take([7, 0]);
  board.take([6, 0]);
  board.place([6, 0], { player: 0, kind: "pawn" });
  expect(board.legalMoves([6, 0], true)).toContainEqual({ from: [6, 0], to: [7, 0], captures: false });
});

it("escolhe uma promoção autorizada em 4D e preserva a posição de entrada", () => {
  const board = new Board({
    dimensions: 4,
    sizes: [4, 4, 4, 4],
    numPlayers: 3,
    turnOrder: [2, 0, 1],
    promotions: [{ axis: 0, value: 3 }, { axis: 0, value: 0 }, { axis: 2, value: 0 }],
    promotionOptions: [["camel"], ["rook"], ["balloon"]],
  }, 0);
  board.place([0, 0, 0, 0], { player: 0, kind: "king" });
  board.place([3, 3, 3, 3], { player: 1, kind: "king" });
  board.place([0, 3, 3, 0], { player: 2, kind: "king" });
  board.place([2, 0, 0, 0], { player: 0, kind: "pawn" });
  board.place([1, 1, 0, 0], { player: -1, kind: "wall" });
  const game = state(board);
  game.time.flagged[1] = true;
  const snapshot = board.snapshot();
  const before = JSON.stringify(snapshot);
  const { move } = chooseBotMove({ ...game, board: snapshot }, "capturador", { maxMs: Infinity, random: () => 0 });
  expect(move?.promotionKind).toBe("camel");
  expect(JSON.stringify(snapshot)).toBe(before);
  expect(board.snapshot()).toEqual(snapshot);
  playBotMove(game, move!);
  expect(board.get([3, 0, 0, 0])?.kind).toBe("camel");
  expect(board.currentPlayer).toBe(2);
});

it("retorna um turno completo de Pato mesmo sem orçamento para expandir nós", () => {
  const game = state(standard2D(true));
  const decision = chooseBotMove({ ...game, board: game.board.snapshot() }, "estrategista",
    { maxNodes: 0, maxMs: 0, random: () => 0 });
  expect(decision.nodes).toBe(0);
  expect(decision.move?.duckTo).toBeDefined();
  playBotMove(game, decision.move!);
  expect(game.board.get(decision.move!.duckTo!)?.kind).toBe("duck");
  expect(game.board.currentPlayer).toBe(1);
});

it("o nível 5 repõe o bloqueio do pato ao capturar, ignorando falsos atacantes alinhados", () => {
  const setup = new Board({
    dimensions: 2, sizes: [8, 8], numPlayers: 2, duckChess: true,
    turnOrder: [0, 1], promotions: [null, null],
  });
  setup.place([0, 0], { player: 0, kind: "king" });
  setup.place([2, 4], { player: 0, kind: "knight" });
  setup.place([7, 7], { player: 1, kind: "king" });
  setup.place([0, 5], { player: 1, kind: "bishop" });
  setup.place([7, 0], { player: 1, kind: "rook" });
  setup.place([4, 5], { player: 1, kind: "queen" });
  const snapshot = setup.snapshot();
  snapshot.cells["6_0"] = { player: -1, kind: "duck" };
  const board = Board.fromSnapshot(snapshot);
  const game = state(board);
  const { move } = chooseBotMove({ ...game, board: snapshot }, "mestre", {
    maxMs: Infinity, maxNodes: 1, random: () => 0,
  });
  expect(move?.to).toEqual([4, 5]);
  expect(move?.duckTo).toEqual([5, 0]);
  playBotMove(game, move!);
  expect(isSquareAttacked(board, [0, 0], 1)).toBe(false);
});

it("o nível 5 prioriza a defesa do rei aliado antes de cortar os lances em 4D", () => {
  const board = new Board({
    dimensions: 4, sizes: [6, 6, 6, 6], numPlayers: 3, turnOrder: [0, 1, 2],
    promotions: [null, null, null], teams: [0, 1, 0],
  });
  board.place([0, 0, 0, 0], { player: 0, kind: "king" });
  board.place([2, 2, 2, 2], { player: 0, kind: "queen" });
  board.place([5, 4, 5, 5], { player: 1, kind: "king" });
  board.place([5, 4, 0, 0], { player: 1, kind: "rook" });
  board.place([0, 4, 0, 0], { player: 2, kind: "king" });
  const game = state(board);
  expect(board.legalMoves([2, 2, 2, 2]).length).toBeGreaterThan(56);
  expect(isInCheck(board, 2)).toBe(true);
  const { move } = chooseBotMove({ ...game, board: board.snapshot() }, "mestre", {
    maxMs: Infinity, maxNodes: 1, random: () => 0,
  });
  playBotMove(game, move!);
  expect(isInCheck(board, 2)).toBe(false);
});

it("o nível 5 protege o avanço do peão aliado e alcança a vez dele na busca 4D", () => {
  const board = new Board({
    dimensions: 4, sizes: [6, 6, 2, 2], numPlayers: 4, turnOrder: [0, 1, 2, 3],
    promotions: [5, 0, 5, 0].map(value => ({ axis: 0, value })), teams: [3, 1, 3, 1],
  });
  board.place([2, 0, 0, 0], { kind: "king", player: 0 });
  board.place([5, 5, 0, 1], { kind: "king", player: 1 });
  board.place([0, 5, 0, 0], { kind: "king", player: 2 });
  board.place([5, 4, 1, 0], { kind: "king", player: 3 });
  board.place([3, 2, 1, 1], { kind: "pawn", player: 2 });
  const game = state(board);
  const position = { ...game, board: board.snapshot() };
  const options = { maxMs: Infinity, timed: true, random: () => 0 };
  const quick = chooseBotMove(position, "mestre", { ...options, maxNodes: 23 });
  playBotMove(game, quick.move!);
  expect(isSquareAttacked(board, [4, 2, 1, 1], 0)).toBe(true);

  const deeper = chooseBotMove(position, "mestre", { ...options, maxNodes: 950 });
  expect(deeper.depth).toBeGreaterThanOrEqual(3);
  expect(deeper.nodes).toBeLessThanOrEqual(950);
});

it("o nível 5 encontra o mate 4D antes de esgotar oito nós em lances de centralização", () => {
  const board = new Board({
    dimensions: 4, sizes: [5, 5, 2, 2], numPlayers: 2, turnOrder: [0, 1],
    promotions: [null, null],
  });
  board.place([4, 2, 0, 0], { kind: "king", player: 0 });
  board.place([4, 4, 0, 0], { kind: "king", player: 1 });
  board.place([2, 3, 0, 0], { kind: "queen", player: 0 });
  const game = state(board);
  const { move, nodes } = chooseBotMove({ ...game, board: board.snapshot() }, "mestre", {
    maxMs: Infinity, maxNodes: 8, random: () => 0,
  });
  expect(nodes).toBeLessThanOrEqual(8);
  playBotMove(game, move!);
  expect(game.result).toMatchObject({ type: "checkmate", winner: 0 });
});

it("aproxima o rei em vários eixos e reconhece o mate após a fuga para o centro em 4D", () => {
  const board = new Board({
    dimensions: 4, sizes: [6, 6, 6, 6], numPlayers: 2, turnOrder: [0, 1],
    promotions: [null, null],
  });
  board.place([4, 2, 3, 1], { kind: "king", player: 0 });
  board.place([4, 5, 1, 4], { kind: "king", player: 1 });
  board.place([0, 4, 5, 3], { kind: "queen", player: 0 });
  const game = state(board);
  const pick = (maxNodes: number) => chooseBotMove({ ...game, board: board.snapshot() }, "mestre", {
    maxMs: Infinity, maxNodes, random: () => 0,
  });
  const approach = pick(120);
  expect(approach.move).toMatchObject({ from: [4, 2, 3, 1], to: [4, 3, 2, 2] });
  playBotMove(game, approach.move!);
  playBotMove(game, { from: [4, 5, 1, 4], to: [3, 5, 2, 3] });
  const finish = pick(1);
  expect(finish.nodes).toBe(1);
  playBotMove(game, finish.move!);
  expect(game.result).toMatchObject({ type: "checkmate", winner: 0 });
});

it("antecipa o apoio do rei mesmo cedendo mais fugas imediatas no hipercubo", () => {
  const board = new Board({ dimensions: 4, sizes: [6, 6, 6, 6], numPlayers: 2,
    turnOrder: [0, 1], promotions: [null, null] });
  board.place([0, 1, 4, 5], { kind: "king", player: 0 });
  board.place([1, 3, 0, 3], { kind: "king", player: 1 });
  board.place([0, 5, 4, 5], { kind: "queen", player: 0 });
  const game = state(board);
  const move = chooseBotMove({ ...game, board: board.snapshot() }, "mestre", {
    maxNodes: 950, maxMs: Infinity, random: () => 0,
  });
  expect(move.depth).toBeGreaterThanOrEqual(2);
  expect(move.move).toMatchObject({ from: [0, 1, 4, 5], to: [1, 2, 3, 4] });
  playBotMove(game, move.move!);
  expect(board.legalMoves(board.kingPos(1)!)).toHaveLength(52);
  expect(move.forcedMateIn).toBeUndefined();
});

it("aproxima o rei antes dos xeques do final 8⁴ com 950 nós", () => {
  const board = new Board({ dimensions: 4, sizes: [8, 8, 8, 8], numPlayers: 2,
    turnOrder: [0, 1], promotions: [null, null] });
  board.place([5, 2, 3, 6], { kind: "king", player: 0 });
  board.place([0, 7, 2, 7], { kind: "king", player: 1 });
  board.place([6, 7, 1, 4], { kind: "queen", player: 0 });
  const position = { ...state(board), board: board.snapshot() };
  const options = { maxMs: Infinity, maxNodes: 950, random: () => 0 };
  const decision = chooseBotMove(position, "mestre", options);
  expect(decision.move).toMatchObject({ from: [5, 2, 3, 6], to: [4, 3, 2, 7] });
  expect(decision.nodes).toBeLessThanOrEqual(950);
  expect(decision.forcedMateIn).toBeUndefined();
  const other = { ...options, maxNodes: 1200 };
  expect(chooseBotMove(position, "mestre", other))
    .toEqual(chooseBotMove(position, "mestre", { ...other, mate4d: "tres" }));
});

it("confirma um mate em dois em 4D somente depois de verificar todas as fugas", () => {
  const board = new Board({
    dimensions: 4, sizes: [6, 6, 6, 6], numPlayers: 2, turnOrder: [0, 1],
    promotions: [null, null],
  });
  board.place([2, 0, 0, 0], { kind: "king", player: 0 });
  board.place([0, 0, 0, 0], { kind: "king", player: 1 });
  board.place([0, 3, 1, 1], { kind: "queen", player: 0 });
  const game = state(board);
  const position = { ...game, board: board.snapshot() };
  const options = { maxMs: Infinity, random: () => 0 };
  const partial = chooseBotMove(position, "mestre", { ...options, maxNodes: 12 });
  expect(partial.nodes).toBeLessThanOrEqual(12);
  expect(partial.mateReplies).toBeUndefined();
  const plan = chooseBotMove(position, "mestre", { ...options, maxNodes: 13 });
  expect(plan).toMatchObject({ mateReplies: 6, nodes: 13 });
  playBotMove(game, plan.move!);
  expect(game.result).toBeNull();
  const replies = board.legalMoves([0, 0, 0, 0]);
  expect(replies).toHaveLength(plan.mateReplies!);
  for (const reply of replies) {
    const branch = state(board.forkPosition());
    playBotMove(branch, reply);
    const finish = chooseBotMove({ ...branch, board: branch.board.snapshot() }, "mestre", {
      ...options, maxNodes: 1,
    });
    playBotMove(branch, finish.move!);
    expect(branch.result).toMatchObject({ type: "checkmate", winner: 0 });
  }
});

it("reproduz o mate em até três lances contra todas as defesas em 4D", () => {
  const board = new Board({ dimensions: 4, sizes: [4, 4, 4, 4], numPlayers: 2,
    turnOrder: [0, 1], promotions: [null, null] });
  board.place([3, 1, 3, 1], { kind: "king", player: 0 });
  board.place([2, 3, 0, 3], { kind: "king", player: 1 });
  board.place([2, 0, 2, 0], { kind: "queen", player: 0 });
  const pick = (game: EngineGame, maxNodes: number) => chooseBotMove(
    { ...game, board: game.board.snapshot() }, "mestre", { maxMs: Infinity, maxNodes, random: () => 0 });
  function prove(game: EngineGame, remaining: number) {
    const decision = pick(game, 950);
    if (remaining === 3) {
      expect(decision.forcedMateIn).toBe(3);
      const partial = pick(game, 120);
      expect(partial.nodes).toBeLessThanOrEqual(120);
      expect(partial.forcedMateIn).toBeUndefined();
    }
    playBotMove(game, decision.move!);
    if (game.result || remaining === 1) {
      expect(game.result).toMatchObject({ type: "checkmate", winner: 0 });
      return;
    }
    const replies = game.board.legalMoves(game.board.kingPos(1)!);
    expect(replies.length).toBeGreaterThan(0);
    expect(decision.mateReplies).toBe(replies.length);
    for (const reply of replies) {
      const branch = state(game.board.forkPosition());
      playBotMove(branch, reply);
      prove(branch, remaining - 1);
    }
  }
  prove(state(board), 3);
});

it("a escolta retoma um objetivo viável e o suspende se o rei aliado estiver em xeque", () => {
  const board = new Board({
    dimensions: 4, sizes: [6, 6, 2, 2], numPlayers: 4, turnOrder: [0, 1, 2, 3],
    promotions: [5, 0, 5, 0].map(value => ({ axis: 0, value })), teams: [0, 1, 0, 1],
  });
  board.place([2, 0, 0, 0], { kind: "king", player: 0 });
  board.place([5, 5, 0, 1], { kind: "king", player: 1 });
  board.place([0, 5, 0, 0], { kind: "king", player: 2 });
  board.place([5, 4, 1, 0], { kind: "king", player: 3 });
  const pawn = [3, 2, 1, 1];
  board.place(pawn, { kind: "pawn", player: 2 });
  const previousPawn = board.get(pawn)!.id;
  const game = state(board);
  const decide = () => chooseBotMove({ ...game, board: board.snapshot() }, "mestre", {
    escort: { previousPawn }, maxMs: Infinity, maxNodes: 23, random: () => 0,
  });
  expect(decide().escortPawn).toBe(previousPawn);
  board.place([0, 3, 0, 0], { kind: "rook", player: 1 });
  expect(isInCheck(board, 2)).toBe(true);
  expect(decide().escortPawn).toBeUndefined();
  board.take([0, 3, 0, 0]);
  board.take(pawn);
  expect(decide().escortPawn).toBeUndefined();
});

it("o nível 5 cobre a casa de promoção em vez de ganhar um cavalo e deixar uma dama livre", () => {
  const board = new Board({
    dimensions: 2, sizes: [8, 8], numPlayers: 2, turnOrder: [0, 1],
    promotions: [{ axis: 0, value: 7 }, { axis: 0, value: 0 }],
  });
  board.place([0, 7], { player: 0, kind: "king" });
  board.place([3, 3], { player: 0, kind: "rook" });
  board.place([7, 7], { player: 1, kind: "king" });
  board.place([1, 0], { player: 1, kind: "pawn" });
  board.place([3, 6], { player: 1, kind: "knight" });
  const game = state(board);
  const decision = chooseBotMove({ ...game, board: board.snapshot() }, "mestre", {
    maxMs: Infinity, maxNodes: 18, random: () => 0,
  });
  expect(decision.depth).toBe(1);
  playBotMove(game, decision.move!);
  playBotMove(game, { from: [1, 0], to: [0, 0], promotionKind: "queen" });
  expect(board.legalMoves(decision.move!.to).some(m => m.captures && m.to[0] === 0 && m.to[1] === 0)).toBe(true);
});

it("prepara a recaptura de uma promoção por passo duplo com três jogadores", () => {
  const board = new Board({ dimensions: 3, sizes: [7, 7, 4], numPlayers: 3, turnOrder: [0, 1, 2],
    promotions: [null, { axis: 0, value: 0 }, null] });
  board.place([0, 6, 3], { kind: "king", player: 0 });
  board.place([6, 6, 0], { kind: "king", player: 1 });
  board.place([6, 0, 3], { kind: "king", player: 2 });
  board.place([3, 3, 1], { kind: "rook", player: 0 });
  board.place([3, 5, 1], { kind: "knight", player: 1 });
  board.place([2, 0, 1], { kind: "pawn", player: 1 });
  const game = state(board);
  const pick = () => chooseBotMove({ ...game, board: board.snapshot() }, "mestre",
    { maxMs: Infinity, maxNodes: 30, random: () => 0 });
  board.place([1, 0, 1], { kind: "wall", player: -1 });
  expect(pick().move?.to).toEqual([3, 5, 1]);
  board.take([1, 0, 1]);
  const decision = pick();
  expect(decision.depth).toBe(1);
  expect(decision.move?.to).toEqual([3, 0, 1]);
  playBotMove(game, decision.move!);
  playBotMove(game, { from: [2, 0, 1], to: [0, 0, 1], promotionKind: "queen" });
  board.setCurrentPlayer(0);
  expect(board.legalMoves([3, 0, 1], true)).toContainEqual({ from: [3, 0, 1], to: [0, 0, 1], captures: true });
});

it("vence no modo Pato ao capturar o rei sem enviar destino para o pato", () => {
  const board = new Board({
    dimensions: 2, sizes: [4, 4], numPlayers: 2, duckChess: true,
    turnOrder: [0, 1], promotions: [null, null],
  });
  board.place([0, 0], { player: 0, kind: "king" });
  board.place([0, 2], { player: 0, kind: "rook" });
  board.place([3, 2], { player: 1, kind: "king" });
  const game = state(board);
  const { move } = chooseBotMove({ ...game, board: board.snapshot() }, "tatico", { maxMs: Infinity });
  expect(move?.to).toEqual([3, 2]);
  expect(move?.duckTo).toBeUndefined();
  playBotMove(game, move!);
  expect(game.result).toMatchObject({ type: "duck", winner: 0, reason: "capture" });
});

it("aprofunda além do perfil enquanto há orçamento e preserva a última iteração completa", () => {
  const board = new Board({
    dimensions: 2, sizes: [5, 5], numPlayers: 2, turnOrder: [0, 1], promotions: [null, null],
  });
  for (let row = 0; row < 5; row++) {
    for (let col = 0; col < 5; col++) {
      if ((row === 0 && col <= 1) || (row === 4 && col >= 3) || (row === 2 && col === 2)) continue;
      board.place([row, col], { player: -1, kind: "wall" });
    }
  }
  board.place([0, 0], { player: 0, kind: "king" });
  board.place([4, 4], { player: 1, kind: "king" });
  board.place([2, 2], { player: 1, kind: "rook" });
  const position = { ...state(board), board: board.snapshot() };
  const depths: number[] = [];
  const options = { maxNodes: 25, maxMs: Infinity, random: () => 0 };
  expect(chooseBotMove(position, "estrategista", options).depth).toBe(4);
  const decision = chooseBotMove(position, "estrategista",
    { ...options, timed: true, onDepth: (depth) => depths.push(depth) });
  expect(decision.depth).toBeGreaterThan(4);
  expect(decision.nodes).toBe(25);
  expect(depths.at(-1)).toBe(decision.depth);
  expect(decision.move).toMatchObject({ from: [0, 0], to: [0, 1] });
});

it("reconhece os estilos e preserva a configuração antiga por padrão", () => {
  const board = standard2D();
  const position = { ...state(board), board: board.snapshot() };
  const options = { maxNodes: 120, maxMs: Infinity, random: () => 0 };
  expect(isBotStyle("constructor")).toBe(false);
  expect(isBotStyle("posicional")).toBe(true);
  for (const level of ["estrategista", "mestre"] as const) {
    expect(chooseBotMove(position, level, { ...options, style: "equilibrado" }))
      .toEqual(chooseBotMove(position, level, options));
  }
  expect(chooseBotMove(position, "tatico", { ...options, style: "agressivo" }))
    .toEqual(chooseBotMove(position, "tatico", options));
});

it.each(Object.keys(BOT_STYLES).filter(isBotStyle))("prefere o mate imediato a uma captura no estilo %s", (style) => {
  const board = new Board({
    dimensions: 2, sizes: [8, 8], numPlayers: 2, turnOrder: [0, 1], promotions: [null, null],
  });
  board.place([5, 5], { player: 0, kind: "king" });
  board.place([5, 6], { player: 0, kind: "queen" });
  board.place([7, 7], { player: 1, kind: "king" });
  board.place([4, 7], { player: 1, kind: "rook" });
  expect(board.legalMoves([5, 6])).toContainEqual(expect.objectContaining({ to: [4, 7], captures: true }));
  const game = state(board);
  const decision = chooseBotMove({ ...game, board: board.snapshot() }, "estrategista",
    { style, maxMs: Infinity, random: () => 0 });
  expect(decision.move).toMatchObject({ from: [5, 6], to: [6, 6] });
  playBotMove(game, decision.move!);
  expect(game.result).toMatchObject({ type: "checkmate", winner: 0 });
});

it.each(["remove", "inert"] as const)("joga capturas intermediária e final no Pato 3D com peças %s", (pieceFate) => {
  const board = new Board({
    dimensions: 3, sizes: [5, 5, 5], numPlayers: 3, duckChess: true,
    turnOrder: [0, 2, 1], promotions: [null, null, null],
  });
  board.place([0, 0, 0], { player: 0, kind: "king" });
  board.place([0, 4, 3], { player: 0, kind: "rook" });
  board.place([0, 0, 1], { player: 2, kind: "king" });
  board.place([4, 4, 0], { player: 2, kind: "rook" });
  board.place([4, 4, 4], { player: 1, kind: "king" });
  const game = state(board);
  game.rules.pieceFate = pieceFate;

  const first = chooseBotMove({ ...game, board: board.snapshot() }, "capturador", {
    maxMs: Infinity, random: () => 0,
  }).move!;
  expect(first.to).toEqual([0, 0, 1]);
  expect(first.duckTo).toBeDefined();
  playBotMove(game, first);
  expect(game.result).toBeNull();
  expect(game.eliminated).toEqual([2]);
  expect(board.currentPlayer).toBe(1);
  expect(board.get([4, 4, 0])?.kind ?? null).toBe(pieceFate === "inert" ? "rook" : null);
  expect(board.inertPlayers.has(2)).toBe(pieceFate === "inert");

  playBotMove(game, { from: [4, 4, 4], to: [4, 4, 3], duckTo: [4, 4, 4] });
  const final = chooseBotMove({ ...game, board: board.snapshot() }, "tatico", {
    maxMs: Infinity, random: () => 0,
  }).move!;
  expect(final).toMatchObject({ from: [0, 4, 3], to: [4, 4, 3] });
  expect(final.duckTo).toBeUndefined();
  playBotMove(game, final);
  expect(game.result).toMatchObject({ type: "duck", reason: "capture", winner: 0 });
  expect(board.get([4, 4, 4])?.kind).toBe("duck");
});

it("produz uma jogada completa numa posição 4D com 24 jogadores mesmo sem tempo de busca", () => {
  const turnOrder = Array.from({ length: 24 }, (_, i) => 23 - i);
  const board = new Board({
    dimensions: 4, sizes: [2, 2, 2, 3], numPlayers: 24, duckChess: true,
    turnOrder, promotions: turnOrder.map(() => null),
  });
  for (let p = 0; p < 24; p++) {
    board.place([p % 2, (p >> 1) % 2, (p >> 2) % 2, Math.floor(p / 8)], { player: p, kind: "king" });
  }
  const game = state(board);
  const decision = chooseBotMove({ ...game, board: board.snapshot() }, "estrategista", {
    maxMs: 0, random: () => 0,
  });
  expect(decision.nodes).toBe(0);
  expect(decision.move?.duckTo).toEqual(decision.move?.from);
  const victim = board.get(decision.move!.to)!.player;
  playBotMove(game, decision.move!);
  expect(game.eliminated).toEqual([victim]);
  expect(game.result).toBeNull();
  expect(board.currentPlayer).toBe(victim === 22 ? 21 : 22);
});

it("usa o pato para proteger o rei da ameaça do próximo adversário na ordem", () => {
  const board = new Board({
    dimensions: 2, sizes: [6, 6], numPlayers: 3, duckChess: true,
    turnOrder: [0, 2, 1], promotions: [null, null, null],
  });
  board.place([0, 0], { player: 0, kind: "king" });
  board.place([5, 5], { player: 1, kind: "king" });
  board.place([4, 4], { player: 2, kind: "king" });
  board.place([4, 0], { player: 2, kind: "rook" });
  board.place([0, 1], { player: -1, kind: "wall" });
  board.place([1, 1], { player: -1, kind: "wall" });
  const game = state(board);
  const decision = chooseBotMove({ ...game, board: board.snapshot() }, "capturador", {
    maxMs: Infinity, random: () => 0,
  });
  expect(decision.move?.to).toEqual([1, 0]);
  expect(decision.move?.duckTo).toEqual([3, 0]);
  playBotMove(game, decision.move!);
  expect(board.currentPlayer).toBe(2);
  expect(board.legalMoves([4, 0]).map((move) => move.to)).not.toContainEqual([1, 0]);
});

it("copia a posição de busca com pato, Coringa, en passant e promoção sem compartilhar peças", () => {
  const board = standard2D(true);
  board.place([3, 4], { kind: "joker", player: 1 });
  board.setPromotionOptions([["rook"], ["queen"]]);
  board.move([1, 3], [3, 3], undefined, [2, 2]);
  const snapshot = board.snapshot();
  const branch = board.forkPosition();
  expect(branch.snapshot()).toEqual(snapshot);
  expect(branch.enPassant?.pawnPos).toEqual([3, 3]);
  expect(branch.jokerPattern(1)).toBe("pawn");
  branch.move([6, 3], [4, 3], undefined, [5, 2]);
  branch.get([3, 4])!.kind = "rook";
  expect(board.snapshot()).toEqual(snapshot);
});

it("preserva a posição ao reutilizar coordenadas entre ramos de busca", () => {
  const board = new Board({
    dimensions: 4, sizes: [12, 13, 14, 15], numPlayers: 2, turnOrder: [0, 1], promotions: [null, null],
  });
  const from = [10, 11, 12, 13];
  board.place(from, { kind: "king", player: 0 });
  from[0] = 0;
  const fork = board.forkPosition();
  const [pos] = [...fork.iterPieces()][0];
  expect(pos).toEqual([10, 11, 12, 13]);
  expect(Object.isFrozen(pos)).toBe(true);
  fork.move(pos, [9, 11, 12, 13]);
  expect(fork.kingPos(0)).toEqual([9, 11, 12, 13]);
  expect(board.kingPos(0)).toEqual(pos);
  expect(board.snapshot().cells["10_11_12_13"]).toMatchObject({ kind: "king", player: 0 });
  expect(Board.fromSnapshot(board.snapshot()).snapshot()).toEqual(board.snapshot());
});
