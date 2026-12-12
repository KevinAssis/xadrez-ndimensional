import { describe, expect, it } from "vitest";
import {
  Board,
  VARIANT_KINDS,
  applyMoveOutcome,
  defaultRules,
  displayMs,
  newTimeState,
  settleTime,
  pieceAttacks,
  resolveGame,
  standard2D,
  type EngineGame,
} from "../index";

function makeBoard(dimensions = 2, duckChess = false): Board {
  return new Board({
    dimensions,
    sizes: Array(dimensions).fill(8),
    numPlayers: 2,
    promotions: [{ axis: 0, value: 7 }, { axis: 0, value: 0 }],
    turnOrder: [0, 1],
    duckChess,
  });
}

function engine(board: Board): EngineGame {
  return {
    board,
    rules: defaultRules(board.d),
    scores: board.turnOrder.map(() => 0),
    eliminated: [],
    scoreLog: [],
    history: [],
    result: null,
    lastMover: null,
    time: { flagged: board.turnOrder.map(() => false) },
    drawProposal: null,
    status: "active",
  };
}

describe("Peças variantes", () => {
  it.each([
    ["camel", [1, 4, 3, 2], [2, 2, 3, 2]],
    ["zebra", [1, 4, 4, 2], [2, 3, 3, 2]],
    ["alfil", [2, 4, 4, 2], [3, 3, 3, 2]],
    ["dabbaba", [4, 2, 2, 2], [3, 2, 2, 2]],
  ] as const)("%s usa os mesmos saltos para movimento e ataque em 4D", (kind, to, invalid) => {
    const board = makeBoard(4);
    const from = [4, 4, 2, 2];
    const piece = { kind, player: 0 };
    board.place(from, piece);
    board.place([3, 4, 2, 2], { kind: "wall", player: -1 });
    const destinations = board.legalMoves(from).map((move) => move.to);
    expect(destinations).toContainEqual(to);
    expect(destinations).not.toContainEqual(invalid);
    expect(pieceAttacks(board, piece, from, to)).toBe(true);
    expect(pieceAttacks(board, piece, from, invalid)).toBe(false);
  });

  it.each([
    ["archbishop", [1, 1], [2, 2], [3, 3]],
    ["chancellor", [1, 3], [2, 3], [3, 3]],
  ] as const)("%s combina deslizamento com salto de cavalo", (kind, to, blocker, from) => {
    const board = makeBoard();
    const piece = { kind, player: 0 };
    board.place(from, piece);
    const jump = [5, 4];
    expect(board.legalMoves(from).map((move) => move.to)).toEqual(expect.arrayContaining([to, jump]));
    board.place(blocker, { kind: "wall", player: -1 });
    expect(board.legalMoves(from).map((move) => move.to)).toContainEqual(jump);
    expect(pieceAttacks(board, piece, from, to)).toBe(false);
    expect(pieceAttacks(board, piece, from, jump)).toBe(true);
  });

  it("Coringa copia a geometria mesmo depois de restaurar um snapshot e de outro coringa jogar", () => {
    const board = makeBoard();
    board.place([2, 2], { kind: "camel", player: 0 });
    board.place([5, 5], { kind: "joker", player: 1 });
    board.place([0, 0], { kind: "joker", player: 0 });
    expect(board.legalMoves([0, 0])).toEqual([]);
    board.move([2, 2], [3, 5]);
    const restored = Board.fromSnapshot(board.snapshot());
    restored.move([5, 5], [4, 2]);
    expect(restored.jokerPattern(0)).toBe("camel");
    expect(restored.legalMoves([0, 0]).map((move) => move.to)).toContainEqual([3, 1]);
  });

  it("valida a segurança do rei com o padrão que o adversário vai copiar", () => {
    const board = makeBoard();
    board.place([0, 0], { kind: "king", player: 0 });
    board.place([0, 3], { kind: "joker", player: 1 });
    board.place([2, 5], { kind: "rook", player: 0 });
    expect(board.legalMoves([2, 5])).toEqual([]);
    expect(board.legalMoves([0, 0]).map((move) => move.to)).toContainEqual([1, 0]);
  });
});

describe("Modo Pato", () => {
  it("valida o turno inteiro antes de mover e restaura o pato do snapshot", () => {
    const board = standard2D(true);
    const before = board.snapshot();
    expect(() => board.move([1, 4], [3, 4])).toThrow(/pato/);
    expect(() => board.move([1, 4], [3, 4], undefined, [3, 4])).toThrow(/pato/);
    expect(board.snapshot()).toEqual(before);

    expect(board.move([1, 4], [3, 4], undefined, [1, 4]).duck).toEqual({ from: null, to: [1, 4] });
    const restored = Board.fromSnapshot(board.snapshot());
    expect(restored.currentPlayer).toBe(1);
    expect(restored.get([1, 4])).toEqual({ kind: "duck", player: -1 });
    expect(() => restored.move([6, 4], [4, 4], undefined, [1, 4])).toThrow(/pato/);
    restored.move([6, 4], [4, 4], undefined, [2, 4]);
    expect(restored.legalMoves([0, 4]).map((move) => move.to)).toContainEqual([1, 4]);
  });

  it("bloqueia a casa de en passant e mantém o salto sobre o pato", () => {
    const board = makeBoard(2, true);
    board.place([1, 3], { kind: "pawn", player: 0 });
    board.place([3, 2], { kind: "pawn", player: 1 });
    board.place([1, 2], { kind: "knight", player: 1 });
    board.move([1, 3], [3, 3], undefined, [2, 3]);
    expect(board.legalMoves([3, 2]).map((move) => move.to)).not.toContainEqual([2, 3]);
    expect(board.legalMoves([1, 2]).map((move) => move.to)).toContainEqual([3, 1]);
  });

  it("ganha ao capturar o rei, sem segundo passo", () => {
    const board = makeBoard(2, true);
    board.place([3, 4], { kind: "king", player: 0 });
    board.place([3, 5], { kind: "king", player: 1 });
    const game = engine(board);
    const result = board.move([3, 4], [3, 5]);
    applyMoveOutcome(game, 0, result.captured, new Set(), {
      from: [3, 4], to: [3, 5], piece: "king", promoted: null,
    });
    expect(game.result).toMatchObject({ type: "duck", reason: "capture", winner: 0 });
    expect(game.history.map((entry) => entry.type)).toEqual(["move", "duck"]);
  });

  it.each(["remove", "inert"] as const)("elimina o rei intermediário e continua conforme o destino %s", (pieceFate) => {
    const board = new Board({
      dimensions: 3, sizes: [5, 5, 5], numPlayers: 3, duckChess: true,
      turnOrder: [0, 2, 1], promotions: [null, null, null],
    });
    board.place([0, 0, 0], { kind: "king", player: 0 });
    board.place([0, 0, 1], { kind: "king", player: 2 });
    board.place([0, 0, 3], { kind: "king", player: 1 });
    board.place([4, 4, 4], { kind: "rook", player: 2 });
    const game = engine(board);
    game.rules.pieceFate = pieceFate;

    const before = board.snapshot();
    expect(() => board.move([0, 0, 0], [0, 0, 1])).toThrow(/pato/);
    expect(board.snapshot()).toEqual(before);

    const move = board.move([0, 0, 0], [0, 0, 1], undefined, [1, 1, 1]);
    applyMoveOutcome(game, 0, move.captured, new Set(), {
      from: [0, 0, 0], to: [0, 0, 1], piece: "king", promoted: null, duck: move.duck,
    });
    expect(game.eliminated).toEqual([2]);
    expect(game.result).toBeNull();
    expect(game.history[0]).toMatchObject({ capturedPlayer: 2, checkmate: null });
    expect(board.currentPlayer).toBe(1);
    if (pieceFate === "inert") {
      expect(board.inertPlayers.has(2)).toBe(true);
      expect(board.get([4, 4, 4])?.kind).toBe("rook");
    } else {
      expect(board.get([4, 4, 4])).toBeNull();
      expect(game.history[0]).toMatchObject({
        removedPieces: [{ position: [4, 4, 4], kind: "rook", player: 2 }],
      });
    }

    board.setCurrentPlayer(0);
    board.move([0, 0, 1], [0, 0, 2], undefined, [0, 0, 1]);
    board.setCurrentPlayer(0);
    const final = board.move([0, 0, 2], [0, 0, 3]);
    applyMoveOutcome(game, 0, final.captured, new Set(), {
      from: [0, 0, 2], to: [0, 0, 3], piece: "king", promoted: null,
    });
    expect(game.result).toMatchObject({ type: "duck", reason: "capture", winner: 0 });
    expect(board.get([0, 0, 1])?.kind).toBe("duck");
  });

  it("aceita a ordem de 24 jogadores em uma salva 4D", () => {
    const turnOrder = Array.from({ length: 24 }, (_, i) => 23 - i);
    const b = new Board({
      dimensions: 4, sizes: [2, 2, 2, 3], numPlayers: 24, duckChess: true,
      turnOrder, promotions: turnOrder.map(() => null),
    });
    expect(Board.fromSnapshot(b.snapshot()).turnOrder).toEqual(turnOrder);
    expect(b.currentPlayer).toBe(23);
  });

  it("transfere o tempo de ampulheta somente para quem segue na partida", () => {
    const time = newTimeState({ kind: "hourglass", baseMs: 10_000 }, 3, 0);
    expect(displayMs(time, 1, 0, 2_000, [2])).toBe(12_000);
    expect(displayMs(time, 2, 0, 2_000, [2])).toBe(0);
    settleTime(time, 0, 2_000, [2]);
    expect(time.remainingMs).toEqual([8_000, 12_000, 10_000]);
  });

  it("ganha quando o jogador da vez fica sem movimento", () => {
    const board = makeBoard(2, true);
    board.place([0, 0], { kind: "king", player: 0 });
    board.place([7, 7], { kind: "king", player: 1 });
    for (const pos of [[0, 1], [1, 0], [1, 1]]) {
      board.place(pos, { kind: "wall", player: -1 });
    }
    expect(resolveGame(engine(board))).toMatchObject({ type: "duck", reason: "stalemate", winner: 0 });
  });
});

describe("Catálogo ampliado", () => {
  it("registra cada peça para promoção, pontuação e restauração", () => {
    for (const kind of VARIANT_KINDS) {
      const board = makeBoard();
      board.setPromotionOptions([[kind], ["queen"]]);
      board.place([6, 0], { kind: "pawn", player: 0 });
      board.move([6, 0], [7, 0], kind);
      const restored = Board.fromSnapshot(board.snapshot());
      expect(restored.get([7, 0])?.kind).toBe(kind);
      expect(defaultRules().scoring.capture[kind]).toBeGreaterThan(0);
    }
    expect(makeBoard().promotionOptions[0]).not.toContain("nightrider");
  });

  it("Gnu e Ali Babá combinam dois saltos, sem depender de eixos específicos", () => {
    const board = makeBoard(4);
    const from = [2, 2, 2, 2];
    board.place(from, { kind: "gnu", player: 0 });
    const gnu = board.legalMoves(from).map(({ to }) => to);
    expect(gnu).toContainEqual([2, 5, 2, 3]);
    expect(gnu).toContainEqual([2, 4, 2, 3]);
    board.take(from);
    board.place(from, { kind: "alibaba", player: 0 });
    const alibaba = board.legalMoves(from).map(({ to }) => to);
    expect(alibaba).toContainEqual([4, 2, 2, 2]);
    expect(alibaba).toContainEqual([2, 4, 2, 4]);
    expect(alibaba).not.toContainEqual([2, 4, 2, 3]);
  });

  it("Nightrider passa por entre pousos e para no primeiro pouso ocupado", () => {
    const board = makeBoard();
    const from = [0, 0];
    const piece = { kind: "nightrider", player: 0 } as const;
    board.place(from, piece);
    board.place([0, 1], { kind: "wall", player: -1 });
    board.place([2, 4], { kind: "rook", player: 1 });
    expect(board.legalMoves(from)).toContainEqual({ from, to: [1, 2], captures: false });
    expect(board.legalMoves(from)).toContainEqual({ from, to: [2, 4], captures: true });
    expect(pieceAttacks(board, piece, from, [3, 6])).toBe(false);
    board.take([2, 4]);
    expect(pieceAttacks(board, piece, from, [3, 6])).toBe(true);
  });

  it("Gafanhoto precisa de apoio e Canguru de Dawson precisa de dois", () => {
    const board = makeBoard();
    const from = [0, 0];
    const grasshopper = { kind: "grasshopper", player: 0 } as const;
    const kangaroo = { kind: "kangaroo", player: 0 } as const;
    board.place(from, grasshopper);
    board.place([0, 2], { kind: "pawn", player: 0 });
    board.place([0, 3], { kind: "rook", player: 1 });
    board.place([0, 4], { kind: "bishop", player: 1 });
    expect(board.legalMoves(from)).toEqual([{ from, to: [0, 3], captures: true }]);
    expect(pieceAttacks(board, grasshopper, from, [0, 4])).toBe(false);
    board.take(from);
    board.place(from, kangaroo);
    expect(board.legalMoves(from)).toEqual([{ from, to: [0, 4], captures: true }]);
    board.take([0, 2]);
    board.place([0, 2], { kind: "wall", player: -1 });
    expect(board.legalMoves(from)).toEqual([]);
    expect(pieceAttacks(board, kangaroo, from, [0, 4])).toBe(false);
  });

  it("Contra-gafanhoto só usa apoio adjacente, e o Cavalo saltador usa um salto de cavalo", () => {
    const board = makeBoard();
    const from = [0, 0];
    const contra = { kind: "contragrasshopper", player: 0 } as const;
    const hopper = { kind: "knight-hopper", player: 0 } as const;
    board.place([0, 2], { kind: "rook", player: 1 });
    expect(pieceAttacks(board, contra, from, [0, 4])).toBe(false);
    board.place([0, 1], { kind: "rook", player: 0 });
    expect(pieceAttacks(board, contra, from, [0, 2])).toBe(true);
    expect(pieceAttacks(board, contra, from, [0, 3])).toBe(false);
    expect(pieceAttacks(board, hopper, from, [2, 4])).toBe(false);
    board.place([1, 2], { kind: "pawn", player: 0 });
    expect(pieceAttacks(board, hopper, from, [2, 4])).toBe(true);
    expect(pieceAttacks(board, hopper, from, [3, 6])).toBe(false);
  });

  it("Mao e Moa consultam pivôs distintos e Mao saltador requer peça de apoio", () => {
    const board = makeBoard();
    const from = [0, 0];
    const target = [2, 1];
    board.place([1, 0], { kind: "rook", player: 1 });
    expect(pieceAttacks(board, { kind: "mao", player: 0 }, from, target)).toBe(false);
    expect(pieceAttacks(board, { kind: "moa", player: 0 }, from, target)).toBe(true);
    expect(pieceAttacks(board, { kind: "mao-hopper", player: 0 }, from, target)).toBe(true);
    board.place([1, 1], { kind: "wall", player: -1 });
    expect(pieceAttacks(board, { kind: "moa", player: 0 }, from, target)).toBe(false);
    expect(pieceAttacks(board, { kind: "moa-hopper", player: 0 }, from, target)).toBe(false);
  });

  it("Rosa encadeia um arco num único plano em 4D e não pula pousos ocupados", () => {
    const board = makeBoard(4);
    const from = [0, 0, 0, 0];
    const target = [0, 3, 0, 3];
    const rose = { kind: "rose", player: 0 } as const;
    board.place(from, rose);
    expect(pieceAttacks(board, rose, from, target)).toBe(true);
    expect(board.legalMoves(from).map(({ to }) => to)).toContainEqual(target);
    expect(pieceAttacks(board, rose, from, [1, 3, 0, 3])).toBe(false);
    board.place([0, 1, 0, 2], { kind: "wall", player: -1 });
    board.place([0, 2, 0, 1], { kind: "rook", player: 0 });
    expect(pieceAttacks(board, rose, from, target)).toBe(false);
    expect(board.legalMoves(from).map(({ to }) => to)).not.toContainEqual(target);
    expect(board.legalMoves(from).map(({ to }) => to)).not.toContainEqual(from);
  });

  it("Canhão desliza em casas livres e ataca apenas depois de um apoio", () => {
    const board = makeBoard();
    const from = [0, 0];
    const cannon = { kind: "pao", player: 0 } as const;
    board.place(from, cannon);
    board.place([0, 2], { kind: "pawn", player: 0 });
    board.place([0, 4], { kind: "rook", player: 1 });
    const moves = board.legalMoves(from);
    expect(moves).toContainEqual({ from, to: [0, 1], captures: false });
    expect(moves).not.toContainEqual({ from, to: [0, 3], captures: false });
    expect(moves).toContainEqual({ from, to: [0, 4], captures: true });
    expect(pieceAttacks(board, cannon, from, [0, 1])).toBe(false);
    expect(pieceAttacks(board, cannon, from, [0, 5])).toBe(false);
  });

  it("valida o xeque do Canhão com uma peça deslocada para a linha de ataque", () => {
    const board = makeBoard();
    board.place([0, 0], { kind: "king", player: 0 });
    board.place([0, 5], { kind: "pao", player: 1 });
    board.place([2, 2], { kind: "rook", player: 0 });
    expect(board.legalMoves([2, 2]).map(({ to }) => to)).not.toContainEqual([0, 2]);
    expect(board.legalMoves([2, 2]).map(({ to }) => to)).toContainEqual([1, 2]);
  });

  it("Equissaltadores aceitam pivôs fora das diagonais e só o francês ignora bloqueios", () => {
    const board = makeBoard();
    const from = [0, 0];
    const piece = { kind: "equihopper", player: 0 } as const;
    board.place(from, piece);
    board.place([1, 2], { kind: "rook", player: 0 });
    board.place([2, 2], { kind: "rook", player: 0 });
    board.place([1, 1], { kind: "wall", player: -1 });
    expect(board.legalMoves(from).map(({ to }) => to)).toContainEqual([2, 4]);
    expect(pieceAttacks(board, piece, from, [4, 4])).toBe(false);
    expect(pieceAttacks(board, { kind: "nonstop-equihopper", player: 0 }, from, [4, 4])).toBe(true);
    expect(pieceAttacks(board, piece, from, [3, 3])).toBe(false);
  });

  it("Grifo pode continuar para fora da diagonal, só com o pivô livre", () => {
    const board = makeBoard();
    const from = [0, 0];
    const griffon = { kind: "griffon", player: 0 } as const;
    board.place(from, griffon);
    expect(pieceAttacks(board, griffon, from, [1, 1])).toBe(true);
    expect(pieceAttacks(board, griffon, from, [5, 1])).toBe(true);
    expect(pieceAttacks(board, griffon, from, [2, 2])).toBe(false);
    board.place([1, 1], { kind: "wall", player: -1 });
    expect(pieceAttacks(board, griffon, from, [5, 1])).toBe(false);
  });

  it("Lança e Cavalo do Shogi herdam o eixo e o sentido do exército", () => {
    const board = new Board({
      dimensions: 3, sizes: [6, 6, 6], numPlayers: 2,
      promotions: [{ axis: 1, value: 0 }, { axis: 1, value: 5 }], turnOrder: [0, 1],
    });
    const from = [2, 3, 2];
    const lance = { kind: "lance", player: 0 } as const;
    const shogiKnight = { kind: "shogi-knight", player: 0 } as const;
    expect(pieceAttacks(board, lance, from, [2, 0, 2])).toBe(true);
    expect(pieceAttacks(board, lance, from, [2, 5, 2])).toBe(false);
    expect(pieceAttacks(board, shogiKnight, from, [2, 1, 3])).toBe(true);
    expect(pieceAttacks(board, shogiKnight, from, [2, 2, 4])).toBe(false);
  });
});
