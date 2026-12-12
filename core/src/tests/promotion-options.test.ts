import { describe, it, expect } from "vitest";
import {
  Board,
  DEFAULT_PROMOTION_OPTIONS,
  PROMOTION_KINDS,
  type PieceKind,
  type Position,
  type PromotionPlane,
} from "../index";

const P0: PromotionPlane = { axis: 0, value: 7 };
const P1: PromotionPlane = { axis: 0, value: 0 };

function makeBoard(
  opts: {
    promotions?: (PromotionPlane | null)[];
    promotionOptions?: PieceKind[][];
    currentPlayer?: number;
  } = {}
): Board {
  const promotions = opts.promotions ?? [P0, P1];
  return new Board(
    {
      dimensions: 2,
      sizes: [8, 8],
      numPlayers: 2,
      promotions,
      promotionOptions: opts.promotionOptions,
      turnOrder: [0, 1],
    },
    opts.currentPlayer
  );
}

/** Coloca um peão do player 0 em [6,0] e joga até o plano (7,0). */
function promoteTo(
  b: Board,
  promotionKind?: PieceKind,
  from: Position = [6, 0],
  to: Position = [7, 0]
): PieceKind {
  b.place(from, { kind: "pawn", player: 0 });
  b.move(from, to, promotionKind);
  return b.get(to)!.kind;
}

describe("Promotion options (peças em que o peão pode se promover)", () => {
  it("padrão: todas as promovíveis, menos amazona (e nunca rei/peão/parede)", () => {
    const b = makeBoard();
    expect([...DEFAULT_PROMOTION_OPTIONS]).toEqual([
      "bishop",
      "rook",
      "knight",
      "unicorn",
      "balloon",
      "queen",
    ]);
    expect(b.promotionOptions).toHaveLength(2);
    for (const opts of b.promotionOptions) {
      expect(opts).toEqual([...DEFAULT_PROMOTION_OPTIONS]);
      expect(opts).not.toContain("king");
      expect(opts).not.toContain("pawn");
      expect(opts).not.toContain("wall");
      expect(opts).not.toContain("amazon");
    }
    expect(PROMOTION_KINDS).toContain("amazon"); // amazona é opcional (liga/desliga)
  });

  it("peão promove a peça escolhida, se estiver nas opções", () => {
    const b = makeBoard({ promotionOptions: [["bishop"], ["rook"]] });
    expect(promoteTo(b, "bishop")).toBe("bishop");
    expect(b.get([7, 0])!.kind).toBe("bishop");
  });

  it("promocao fora das opcoes = erro", () => {
    const b = makeBoard({ promotionOptions: [["bishop"], ["rook"]] });
    b.place([6, 0], { kind: "pawn", player: 0 });
    expect(() => b.move([6, 0], [7, 0], "queen")).toThrowError(/opcoes de promocao/);
    expect(b.get([6, 0])!.kind).toBe("pawn"); // jogada não aplicada
  });

  it("promocao para rei = sempre erro (mesmo sem opções)", () => {
    const b = makeBoard();
    b.place([6, 0], { kind: "pawn", player: 0 });
    expect(() => b.move([6, 0], [7, 0], "king")).toThrowError(/rei/);
  });

  it("sem escolha: rainha se permitida, senão a 1ª opção", () => {
    const b1 = makeBoard();
    expect(promoteTo(b1)).toBe("queen");
    const b2 = makeBoard({ promotionOptions: [["knight", "bishop"], ["bishop"]] });
    expect(promoteTo(b2)).toBe("knight");
  });

  it("promocao a amazona só se o criador habilitou", () => {
    const b = makeBoard();
    b.place([6, 0], { kind: "pawn", player: 0 });
    expect(() => b.move([6, 0], [7, 0], "amazon")).toThrowError(/opcoes de promocao/);
    const b2 = makeBoard({ promotionOptions: [["amazon"], ["bishop"]] });
    expect(promoteTo(b2, "amazon")).toBe("amazon");
  });

  it("opções são por jogador (o outro não é afetado)", () => {
    const b = makeBoard({ promotionOptions: [["bishop"], ["rook"]], currentPlayer: 1 });
    b.place([1, 0], { kind: "pawn", player: 1 });
    b.move([1, 0], [0, 0], "rook");
    expect(b.get([0, 0])!.kind).toBe("rook");
    expect(b.promotionOptions[0]).toEqual(["bishop"]);
  });

  it("setPromotionOptions: valida tamanho, vazio e kinds inválidos", () => {
    const b = makeBoard();
    expect(() => b.setPromotionOptions([["queen"]])).toThrowError(/elementos/);
    expect(() => b.setPromotionOptions([[], ["queen"]])).toThrowError(/não vazio/);
    expect(() => b.setPromotionOptions([["king"], ["queen"]])).toThrowError(/válida/);
    expect(() => b.setPromotionOptions([["pawn"], ["queen"]])).toThrowError(/válida/);
    expect(() => b.setPromotionOptions([["wall"], ["queen"]])).toThrowError(/válida/);
    expect(() => b.setPromotionOptions([["queen", "queen"], ["queen"]])).toThrowError(
      /repetida/
    );
    b.setPromotionOptions([["queen", "rook"], ["knight"]]);
    expect(b.promotionOptions).toEqual([["queen", "rook"], ["knight"]]);
  });

  it("snapshot → fromSnapshot preserva as opções", () => {
    const b = makeBoard({ promotionOptions: [["bishop"], ["rook", "knight"]] });
    const snap = b.snapshot();
    expect(snap.promotionOptions).toEqual([["bishop"], ["rook", "knight"]]);
    const b2 = Board.fromSnapshot(snap);
    expect(b2.promotionOptions).toEqual([["bishop"], ["rook", "knight"]]);
    expect(promoteTo(b2, "bishop")).toBe("bishop");
  });

  it("salva antiga (snapshot sem promotionOptions) → padrão", () => {
    const b = makeBoard();
    const snap = { ...b.snapshot() };
    delete (snap as Record<string, unknown>).promotionOptions;
    const b2 = Board.fromSnapshot(snap);
    expect(b2.promotionOptions).toEqual([
      [...DEFAULT_PROMOTION_OPTIONS],
      [...DEFAULT_PROMOTION_OPTIONS],
    ]);
    expect(promoteTo(b2)).toBe("queen");
  });

  it("normalização leniente: entradas inválidas viram padrão, válidas ficam", () => {
    const out = Board.normalizePromotionOptions(
      [["queen"], "lixo", ["king"], ["rook", "rook", "bishop"], null, []],
      6
    );
    expect(out).toHaveLength(6);
    expect(out[0]).toEqual(["queen"]);
    expect(out[1]).toEqual([...DEFAULT_PROMOTION_OPTIONS]);
    expect(out[2]).toEqual([...DEFAULT_PROMOTION_OPTIONS]);
    expect(out[3]).toEqual(["rook", "bishop"]);
    expect(out[4]).toEqual([...DEFAULT_PROMOTION_OPTIONS]);
    expect(out[5]).toEqual([...DEFAULT_PROMOTION_OPTIONS]);
  });

  it("construtor: promotionOptions ausente = padrão; presente = valida cada entrada", () => {
    expect(() =>
      new Board({
        dimensions: 2,
        sizes: [8, 8],
        numPlayers: 2,
        promotions: [P0, P1],
        promotionOptions: [["queen"]],
        turnOrder: [0, 1],
      })
    ).toThrowError(/elementos/);
  });
});
