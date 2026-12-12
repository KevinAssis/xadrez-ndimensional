import { describe, it, expect } from "vitest";
import { Board } from "../index";

function board2D(
  opts: { numPlayers?: number; currentPlayer?: number } = {}
): Board {
  const b = new Board(
    {
      dimensions: 2,
      sizes: [8, 8],
      numPlayers: opts.numPlayers ?? 2,
      promotions: [
        { axis: 0, value: 7 },
        { axis: 0, value: 0 },
      ],
      turnOrder: [0, 1],
    },
    opts.currentPlayer
  );
  return b;
}

function board3D(
  opts: { numPlayers?: number; currentPlayer?: number } = {}
): Board {
  return new Board(
    {
      dimensions: 3,
      sizes: [6, 6, 6],
      numPlayers: opts.numPlayers ?? 2,
      promotions: [
        { axis: 0, value: 5 },
        { axis: 0, value: 0 },
      ],
      turnOrder: [0, 1],
    },
    opts.currentPlayer
  );
}

describe("Roque (generalizado nD)", () => {
  it("2D: rei e torre na mesma fila de fundo, lado direito", () => {
    const b = board2D({ currentPlayer: 0 });
    b.place([0, 4], { kind: "king", player: 0 });
    b.place([0, 7], { kind: "rook", player: 0 });
    const moves = b.legalMoves([0, 4]);
    const castle = moves.find((m) => m.castling !== undefined);
    expect(castle).toBeDefined();
    expect(castle!.to).toEqual([0, 6]);
    expect(castle!.castling!.rookFrom).toEqual([0, 7]);
    expect(castle!.castling!.rookTo).toEqual([0, 5]);

    const result = b.move([0, 4], [0, 6]);
    expect(b.get([0, 6])).toMatchObject({ kind: "king", player: 0 });
    expect(b.get([0, 5])).toMatchObject({ kind: "rook", player: 0 });
    expect(result.castling).toBeDefined();
    expect(result.castling).toEqual({
      rookFrom: [0, 7],
      rookTo: [0, 5],
    });
  });

  it("2D: lado esquerdo (torre mais distante — distância 4)", () => {
    const b = board2D({ currentPlayer: 0 });
    b.place([0, 4], { kind: "king", player: 0 });
    b.place([0, 0], { kind: "rook", player: 0 });
    const moves = b.legalMoves([0, 4]);
    const castle = moves.find((m) => m.castling !== undefined);
    expect(castle).toBeDefined();
    expect(castle!.to).toEqual([0, 2]);
    expect(castle!.castling!.rookTo).toEqual([0, 3]);

    b.move([0, 4], [0, 2]);
    expect(b.get([0, 2])).toMatchObject({ kind: "king", player: 0 });
    expect(b.get([0, 3])).toMatchObject({ kind: "rook", player: 0 });
  });

  it("2D: rei in ckeck → roque ilegal", () => {
    const b = board2D({ currentPlayer: 0 });
    b.place([0, 4], { kind: "king", player: 0 });
    b.place([0, 7], { kind: "rook", player: 0 });
    // Adversário com torre atacando o rei (mesmo eixo 1, casa a 5 à frente).
    b.place([0, 2], { kind: "rook", player: 1 });
    const moves = b.legalMoves([0, 4]);
    expect(moves.find((m) => m.castling)).toBeUndefined();
  });

  it("2D: casa cruzada atacada → roque ilegal", () => {
    const b = board2D({ currentPlayer: 0 });
    b.place([0, 4], { kind: "king", player: 0 });
    b.place([0, 7], { kind: "rook", player: 0 });
    // Bispo adversário em [1,6]: ataca [0,5] (casa cruzada) e [0,7],
    // mas NÃO o rei em [0,4]. Sem peça entre rei e torre.
    b.place([1, 6], { kind: "bishop", player: 1 });
    expect(b.legalMoves([0, 4]).find((m) => m.castling)).toBeUndefined();
  });

  it("2D: rei já se moveu → roque ilegal", () => {
    const b = board2D({ currentPlayer: 0 });
    b.place([0, 4], { kind: "king", player: 0 });
    b.place([0, 7], { kind: "rook", player: 0 });
    b.move([0, 4], [1, 4]); // rei se move (uma vez)
    const moves = b.legalMoves([1, 4]);
    expect(moves.find((m) => m.castling)).toBeUndefined();
  });

  it("2D: torre já se moveu → roque ilegal (a outra torre continua)", () => {
    const b = board2D({ currentPlayer: 0 });
    b.place([0, 4], { kind: "king", player: 0 });
    b.place([0, 0], { kind: "rook", player: 0 });
    b.place([0, 7], { kind: "rook", player: 0 });
    // torre em [0,0] se move (depois trocamos o turno p/ mover de novo)
    b.move([0, 0], [0, 1]); // torre se move
    // Agora turno 1: torre de volta? Não faz sentido. Volta ao turno 0.
    // Muda o estado manualmente: não há API pública de turno. Uso um
    // snapshot com currentPlayer=0 e rook já movido.
    const b2 = Board.fromSnapshot({
      d: 2,
      sizes: [8, 8],
      cells: {
        "0_4": { kind: "king", player: 0, id: 1 },
        "0_1": { kind: "rook", player: 0, id: 2 },
        "0_7": { kind: "rook", player: 0, id: 3 },
      },
      pawnMeta: {},
      nextPieceId: 4,
      enPassant: null,
      kingMoved: [],
      inertPlayers: [],
      promotionOptions: [],
      movedRooks: [2], // a torre em [0,1] já se moveu
      currentPlayer: 0,
      numPlayers: 2,
      promotions: [{ axis: 0, value: 7 }, { axis: 0, value: 0 }],
      turnOrder: [0, 1],
    });
    const moves = b2.legalMoves([0, 4]);
    const castle0 = moves.find((m) => m.castling?.rookFrom.join("_") === "0_1".split("_").join("_"));
    const castle7 = moves.find((m) => m.castling?.rookFrom.join("_") === "0_7".split("_").join("_"));
    expect(castle0).toBeUndefined();
    expect(castle7).toBeDefined();
    expect(castle7!.to).toEqual([0, 6]);
  });

  it("2D: rei e torre em fileira diferente → roque ilegal", () => {
    const b = board2D({ currentPlayer: 0 });
    b.place([0, 4], { kind: "king", player: 0 });
    b.place([1, 7], { kind: "rook", player: 0 });
    const moves = b.legalMoves([0, 4]);
    expect(moves.find((m) => m.castling)).toBeUndefined();
  });

  it("2D: distância < 3 → roque ilegal", () => {
    const b = board2D({ currentPlayer: 0 });
    b.place([0, 5], { kind: "king", player: 0 });
    b.place([0, 7], { kind: "rook", player: 0 });
    const moves = b.legalMoves([0, 5]);
    expect(moves.find((m) => m.castling)).toBeUndefined();
  });

  it("2D: peça entre rei e torre → roque ilegal", () => {
    const b = board2D({ currentPlayer: 0 });
    b.place([0, 4], { kind: "king", player: 0 });
    b.place([0, 7], { kind: "rook", player: 0 });
    b.place([0, 5], { kind: "knight", player: 0 });
    const moves = b.legalMoves([0, 4]);
    expect(moves.find((m) => m.castling)).toBeUndefined();
  });

  it("3D: rei e torre na mesma fila de fundo (eixo 0), colineares no eixo 1", () => {
    const b = board3D({ currentPlayer: 0 });
    b.place([0, 1, 2], { kind: "king", player: 0 });
    b.place([0, 4, 2], { kind: "rook", player: 0 });
    const moves = b.legalMoves([0, 1, 2]);
    const castle = moves.find((m) => m.castling);
    expect(castle).toBeDefined();
    // Distância 3; direção +eixo 1; rei cruza [0,2,2] e [0,3,2]... espera:
    // rei em [0,1,2] — distância a [0,4,2] = 3 → rei cruza [0,2,2],[0,3,2] e
    // aterrissa em [0,3,2].
    expect(castle!.to).toEqual([0, 3, 2]);
    expect(castle!.castling!.rookTo).toEqual([0, 2, 2]);

    b.move([0, 1, 2], [0, 3, 2]);
    expect(b.get([0, 3, 2])).toMatchObject({ kind: "king", player: 0 });
    expect(b.get([0, 2, 2])).toMatchObject({ kind: "rook", player: 0 });
  });
});

describe("En passant (generalizado nD)", () => {
  it("2D: duplo passo + captura en passant clássica", () => {
    const b = board2D({ currentPlayer: 1 });
    // p1 (azul/preto) peão em [6,3] — duplo passo → [4,3]
    b.place([6, 3], { kind: "pawn", player: 1 });
    b.move([6, 3], [4, 3]); // duplo passo
    expect(b.enPassant).not.toBeNull();
    expect(b.enPassant!.pawnPos).toEqual([4, 3]);
    expect(b.enPassant!.toward).toBe(-1);

    // p0 peão em [4,2] — lateral adjacente a [4,3]
    b.place([4, 2], { kind: "pawn", player: 0 });
    b.setCurrentPlayer(0); // p0 joga
    const moves = b.legalMoves([4, 2]);
    const ep = moves.find((m) => m.enPassant !== undefined);
    expect(ep).toBeDefined();
    expect(ep!.to).toEqual([5, 3]);
    expect(ep!.enPassant!.capturedAt).toEqual([4, 3]);

    const result = b.move([4, 2], [5, 3]);
    expect(result.captured).toEqual({ kind: "pawn", player: 1 });
    expect(b.get([4, 2])).toBeNull(); // p0 peão saiu da casa
    expect(b.get([4, 3])).toBeNull(); // p1 peão capturado (casa real)
    expect(b.get([5, 3])).toMatchObject({ kind: "pawn", player: 0 });
  });

  it("2D: en passant só na jogada seguinte ao duplo passo", () => {
    const b = board2D({ currentPlayer: 1 });
    b.place([6, 3], { kind: "pawn", player: 1 });
    b.move([6, 3], [4, 3]); // duplo passo
    expect(b.enPassant).not.toBeNull();

    // p0 joga um movimento normal (rei no fundo)
    b.place([0, 4], { kind: "king", player: 0 });
    b.place([0, 0], { kind: "rook", player: 0 });
    b.place([0, 7], { kind: "rook", player: 0 });
    b.setCurrentPlayer(0);
    b.move([0, 4], [1, 4]); // rei se move
    // en passant deve estar consumido
    expect(b.enPassant).toBeNull();
    b.setCurrentPlayer(0);
    const moves = b.legalMoves([1, 4]);
    expect(moves.find((m) => m.enPassant)).toBeUndefined();
  });

  it("2D: en passant bloqueado se expor o rei à captura", () => {
    const b = board2D({ currentPlayer: 1 });
    // p1 peão em [6,3] → [4,3] (duplo passo)
    b.place([6, 3], { kind: "pawn", player: 1 });
    b.move([6, 3], [4, 3]);
    // p0 rei em [4,1]; torre adversária em [4,5] atacando pela fileira
    b.place([4, 1], { kind: "king", player: 0 });
    b.place([4, 5], { kind: "rook", player: 1 });
    // p0 peão em [4,2] (lateral adjacente a [4,3])
    b.place([4, 2], { kind: "pawn", player: 0 });
    b.setCurrentPlayer(0);
    const moves = b.legalMoves([4, 2]);
    // Captura en passant removeria o peão de [4,3] — expõe o rei à torre
    // adversária em [4,5] (a linha [4,4]-[4,3]-[4,2]-[4,1] ficaria limpa).
    expect(moves.find((m) => m.enPassant)).toBeUndefined();
  });

  it("2D: en passant com destino ocupado → ilegal", () => {
    const b = board2D({ currentPlayer: 1 });
    b.place([6, 3], { kind: "pawn", player: 1 });
    b.move([6, 3], [4, 3]);
    // p0 peão em [4,2]; peça adversária no destino [5,3]
    b.place([4, 2], { kind: "pawn", player: 0 });
    b.place([5, 3], { kind: "knight", player: 1 });
    b.setCurrentPlayer(0);
    const moves = b.legalMoves([4, 2]);
    expect(moves.find((m) => m.enPassant)).toBeUndefined();
  });

  it("2D: en passant sem duplo passo prévio → não gera", () => {
    const b = board2D({ currentPlayer: 0 });
    b.place([4, 2], { kind: "pawn", player: 0 });
    b.place([4, 3], { kind: "pawn", player: 1 });
    const moves = b.legalMoves([4, 2]);
    expect(moves.find((m) => m.enPassant)).toBeUndefined();
  });

  it("3D: peão duplo-passo + captura en passant", () => {
    const b = board3D({ currentPlayer: 1 });
    // p1 peão em [5,1,2] — duplo passo → [3,1,2] (eixo 0, plane 0)
    b.place([5, 1, 2], { kind: "pawn", player: 1 });
    b.move([5, 1, 2], [3, 1, 2]);
    // p0 peão em [3,2,2] — mesma posição no eixo 0, lateral adjacente (eixo 1)
    b.place([3, 2, 2], { kind: "pawn", player: 0 });
    b.setCurrentPlayer(0);
    const moves = b.legalMoves([3, 2, 2]);
    const ep = moves.find((m) => m.enPassant !== undefined);
    expect(ep).toBeDefined();
    // Destino: a casa passada [4,1,2] — mesma lateral do capturado (eixo 1)
    expect(ep!.to).toEqual([4, 1, 2]);
    expect(ep!.enPassant!.capturedAt).toEqual([3, 1, 2]);

    b.move([3, 2, 2], [4, 1, 2]);
    expect(b.get([3, 1, 2])).toBeNull(); // capturado
    expect(b.get([4, 1, 2])).toMatchObject({ kind: "pawn", player: 0 });
  });

  it("snapshot persiste e restaura estado de en passant", () => {
    const b = board2D({ currentPlayer: 1 });
    b.place([6, 3], { kind: "pawn", player: 1 });
    b.move([6, 3], [4, 3]);
    const snap = b.snapshot();
    const b2 = Board.fromSnapshot(snap);
    expect(b2.enPassant).toEqual(b.enPassant);
  });
});
