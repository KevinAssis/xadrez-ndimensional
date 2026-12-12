import { describe, it, expect } from "vitest";
import {
  Board,
  standard2D,
  type Move,
  type Position,
  type PromotionPlane,
} from "../index";

// Plano de promoção do player 0 e 1 (tabuleiro 8 em eixo 0).
const P0: PromotionPlane = { axis: 0, value: 7 };
const P1: PromotionPlane = { axis: 0, value: 0 };

/**
 * Cria um tabuleiro com planos de promoção e jogador corrente à vontade.
 * `promotions` opcional (padrão: null por jogador — não afeta peões).
 */
function makeBoard(
  opts: {
    d?: number;
    n?: number;
    numPlayers?: number;
    promotions?: (PromotionPlane | null)[];
    currentPlayer?: number;
  } = {}
): Board {
  const d = opts.d ?? 2;
  const n = opts.n ?? 8;
  const numPlayers = opts.numPlayers ?? 2;
  const promotions = opts.promotions ?? Array(numPlayers).fill(null);
  return new Board(
    {
      dimensions: d,
      sizes: Array(d).fill(n),
      numPlayers,
      promotions,
      turnOrder: Array.from({ length: numPlayers }, (_, i) => i),
    },
    opts.currentPlayer
  );
}

function movesAt(b: Board, pos: Position): Move[] {
  return b.legalMoves(pos);
}

// ---------- REI ----------
describe("Rei (1 casa em qualquer conjunto não vazio de dimensões)", () => {
  it("2D: 8 no centro de 8x8", () => {
    const b = makeBoard({ d: 2, n: 8 });
    b.place([3, 3], { kind: "king", player: 0 });
    expect(movesAt(b, [3, 3])).toHaveLength(8);
  });
  it("3D: 26 no centro de 7^3", () => {
    const b = makeBoard({ d: 3, n: 7 });
    b.place([3, 3, 3], { kind: "king", player: 0 });
    expect(movesAt(b, [3, 3, 3])).toHaveLength(26);
  });
  it("4D: 80 no centro de 7^4", () => {
    const b = makeBoard({ d: 4, n: 7 });
    b.place([3, 3, 3, 3], { kind: "king", player: 0 });
    expect(movesAt(b, [3, 3, 3, 3])).toHaveLength(80);
  });
  it("não se move sobre a própria peça", () => {
    const b = makeBoard({ d: 2, n: 8 });
    b.place([3, 3], { kind: "king", player: 0 });
    b.place([4, 3], { kind: "rook", player: 0 });
    expect(movesAt(b, [3, 3]).some((m) => m.to.join("_") === "4_3")).toBe(
      false
    );
  });
});

// ---------- TORRE ----------
describe("Torre (1 dimensão, qualquer distância)", () => {
  it("2D: 18 no centro de 10x10", () => {
    const b = makeBoard({ d: 2, n: 10 });
    b.place([4, 4], { kind: "rook", player: 0 });
    expect(movesAt(b, [4, 4])).toHaveLength(18);
  });
  it("3D: 18 no centro de 7^3", () => {
    const b = makeBoard({ d: 3, n: 7 });
    b.place([3, 3, 3], { kind: "rook", player: 0 });
    expect(movesAt(b, [3, 3, 3])).toHaveLength(18);
  });
  it("4D: 24 no centro de 7^4", () => {
    const b = makeBoard({ d: 4, n: 7 });
    b.place([3, 3, 3, 3], { kind: "rook", player: 0 });
    expect(movesAt(b, [3, 3, 3, 3])).toHaveLength(24);
  });
  it("bloqueada por aliada: para", () => {
    const b = makeBoard({ d: 2, n: 8 });
    b.place([3, 3], { kind: "rook", player: 0 });
    b.place([4, 3], { kind: "rook", player: 0 });
    const mv = movesAt(b, [3, 3]);
    expect(mv.some((m) => m.to.join("_") === "4_3")).toBe(false);
    expect(mv.length).toBe(10);
  });
  it("captura inimiga e para", () => {
    const b = makeBoard({ d: 2, n: 8 });
    b.place([3, 3], { kind: "rook", player: 0 });
    b.place([5, 3], { kind: "knight", player: 1 });
    const mv = movesAt(b, [3, 3]);
    expect(mv.some((m) => m.to.join("_") === "5_3" && m.captures)).toBe(true);
    expect(mv.some((m) => m.to.join("_") === "6_3")).toBe(false);
  });
});

// ---------- BISPO ----------
describe("Bispo (2 dimensões, mesmo número em cada uma)", () => {
  it("2D: 13 no centro de 8x8", () => {
    const b = makeBoard({ d: 2, n: 8 });
    b.place([3, 3], { kind: "bishop", player: 0 });
    expect(movesAt(b, [3, 3])).toHaveLength(13);
  });
  it("3D: 36 no centro de 7^3", () => {
    const b = makeBoard({ d: 3, n: 7 });
    b.place([3, 3, 3], { kind: "bishop", player: 0 });
    const mv = movesAt(b, [3, 3, 3]);
    expect(mv).toHaveLength(36);
    for (const m of mv) {
      const d = [
        Math.abs(m.to[0] - 3),
        Math.abs(m.to[1] - 3),
        Math.abs(m.to[2] - 3),
      ];
      const changed = d.filter((v) => v > 0);
      expect(changed.length).toBe(2);
      expect(changed[0]).toBe(changed[1]);
    }
  });
  it("4D: 72 no centro de 7^4", () => {
    const b = makeBoard({ d: 4, n: 7 });
    b.place([3, 3, 3, 3], { kind: "bishop", player: 0 });
    expect(movesAt(b, [3, 3, 3, 3])).toHaveLength(72);
  });
});

// ---------- CAVALO ----------
describe("Cavalo (L em 2 dimensões: 2+1)", () => {
  it("2D: 8 no centro de 8x8", () => {
    const b = makeBoard({ d: 2, n: 8 });
    b.place([3, 3], { kind: "knight", player: 0 });
    expect(movesAt(b, [3, 3])).toHaveLength(8);
  });
  it("3D: 24 no centro de 8^3", () => {
    const b = makeBoard({ d: 3, n: 8 });
    b.place([3, 3, 3], { kind: "knight", player: 0 });
    const mv = movesAt(b, [3, 3, 3]);
    expect(mv).toHaveLength(24);
    for (const m of mv) {
      const d = [
        Math.abs(m.to[0] - 3),
        Math.abs(m.to[1] - 3),
        Math.abs(m.to[2] - 3),
      ].sort((a, b) => a - b);
      expect(d).toEqual([0, 1, 2]);
    }
  });
});

// ---------- PEÃO ----------
describe("Peão 2D", () => {
  it("avanço 1 + duplo (primeiro), em direção ao plano", () => {
    const b = makeBoard({ promotions: [P0, P1] });
    b.place([1, 0], { kind: "pawn", player: 0 });
    const keys = movesAt(b, [1, 0]).map((m) => m.to.join("_"));
    expect(keys).toContain("2_0");
    expect(keys).toContain("3_0");
    expect(keys).toHaveLength(2);
  });
  it("captura na diagonal (2 dimensões)", () => {
    const b = makeBoard({ promotions: [P0, P1] });
    b.place([1, 0], { kind: "pawn", player: 0 });
    b.place([2, 1], { kind: "rook", player: 1 });
    const mv = movesAt(b, [1, 0]);
    const keys = mv.map((m) => m.to.join("_"));
    expect(keys).toContain("2_1");
    expect(mv.some((m) => m.to.join("_") === "2_1" && m.captures)).toBe(
      true
    );
    expect(keys).toHaveLength(3);
  });
  it("player 1: avança no sentido -eixo 0, em direção ao plano dele", () => {
    const b = makeBoard({ promotions: [P0, P1], currentPlayer: 1 });
    b.place([6, 0], { kind: "pawn", player: 1 });
    const keys = movesAt(b, [6, 0]).map((m) => m.to.join("_"));
    expect(keys).toContain("5_0");
    expect(keys).toContain("4_0");
    expect(keys).toHaveLength(2);
  });
  it("player 1: captura diagonal", () => {
    const b = makeBoard({ promotions: [P0, P1], currentPlayer: 1 });
    b.place([6, 0], { kind: "pawn", player: 1 });
    b.place([5, 1], { kind: "rook", player: 0 });
    const keys = movesAt(b, [6, 0]).map((m) => m.to.join("_"));
    expect(keys).toContain("5_1");
    expect(keys).toContain("5_0");
    expect(keys).toHaveLength(3);
  });
  it("após o primeiro movimento, só 1 casa", () => {
    const b = makeBoard({ promotions: [P0, P1] });
    b.place([1, 0], { kind: "pawn", player: 0 });
    b.place([1, 1], { kind: "king", player: 1 });
    b.move([1, 0], [2, 0]); // peão 0 avança 1 casa
    b.move([1, 1], [2, 1]); // rei 1 (alternância)
    const keys = movesAt(b, [2, 0]).map((m) => m.to.join("_"));
    expect(keys).toContain("3_0");
    expect(keys).not.toContain("4_0");
    expect(keys).toHaveLength(1);
  });
  it("3D: captura em 2+ dimensões", () => {
    const b = makeBoard({
      d: 3,
      n: 4,
      numPlayers: 3,
      promotions: [{ axis: 0, value: 3 }, { axis: 0, value: 0 }, null],
    });
    b.place([0, 1, 1], { kind: "pawn", player: 0 });
    b.place([1, 2, 1], { kind: "rook", player: 1 });
    b.place([1, 2, 2], { kind: "rook", player: 1 });
    const mv = movesAt(b, [0, 1, 1]);
    const keys = mv.map((m) => m.to.join("_"));
    expect(keys).toContain("1_1_1");
    expect(keys).toContain("2_1_1");
    expect(keys).toContain("1_2_1");
    expect(keys).toContain("1_2_2");
    expect(keys).toHaveLength(4);
    expect(mv.find((m) => m.to.join("_") === "1_1_1")!.captures).toBe(false);
  });
});

describe("Peão 4D", () => {
  it("avança e captura em 2+ dimensões", () => {
    const b = makeBoard({
      d: 4,
      n: 5,
      numPlayers: 4,
      promotions: [{ axis: 0, value: 4 }, { axis: 0, value: 0 }, null, null],
    });
    b.place([0, 1, 1, 1], { kind: "pawn", player: 0 });
    b.place([1, 2, 1, 1], { kind: "rook", player: 1 });
    b.place([1, 2, 2, 2], { kind: "rook", player: 1 });
    const mv = movesAt(b, [0, 1, 1, 1]);
    const keys = mv.map((m) => m.to.join("_"));
    expect(keys).toContain("1_1_1_1");
    expect(keys).toContain("2_1_1_1");
    expect(keys).toContain("1_2_1_1");
    expect(keys).toContain("1_2_2_2");
  });
});

// ---------- PROMOÇÃO (plano de promoção) ----------
describe("Promoção (peão -> peça ao atingir o próprio plano)", () => {
  it("peão 0 promove a rainha ao chegar a eixo0=7", () => {
    const b = makeBoard({ promotions: [P0, P1] });
    b.place([6, 0], { kind: "pawn", player: 0 });
    b.move([6, 0], [7, 0]);
    expect(b.get([7, 0])!.kind).toBe("queen");
  });
  it("peão 0 promove a torre quando pedido", () => {
    const b = makeBoard({ promotions: [P0, P1] });
    b.place([6, 0], { kind: "pawn", player: 0 });
    b.move([6, 0], [7, 0], "rook");
    expect(b.get([7, 0])!.kind).toBe("rook");
  });
  it("peão 1 promove a rainha ao chegar a eixo0=0", () => {
    const b = makeBoard({ promotions: [P0, P1], currentPlayer: 1 });
    b.place([1, 0], { kind: "pawn", player: 1 });
    b.move([1, 0], [0, 0]);
    expect(b.get([0, 0])!.kind).toBe("queen");
  });
  it("promoção em 3D ocorre em todo o plano (qualquer coluna)", () => {
    const b = makeBoard({
      d: 3,
      n: 4,
      numPlayers: 3,
      promotions: [{ axis: 0, value: 3 }, { axis: 0, value: 0 }, null],
    });
    b.place([2, 2, 2], { kind: "pawn", player: 0 });
    b.move([2, 2, 2], [3, 2, 2]);
    expect(b.get([3, 2, 2])!.kind).toBe("queen");
  });
  it("promoção em 4D ocorre em todo o hiperplano", () => {
    const b = makeBoard({
      d: 4,
      n: 5,
      numPlayers: 4,
      promotions: [{ axis: 0, value: 4 }, null, null, null],
    });
    b.place([3, 2, 3, 1], { kind: "pawn", player: 0 });
    b.move([3, 2, 3, 1], [4, 2, 3, 1]);
    expect(b.get([4, 2, 3, 1])!.kind).toBe("queen");
  });
});

// ---------- REGRAS DO PLANO ----------
describe("Regras do plano de promoção", () => {
  it("peão não pode ser colocado no próprio plano", () => {
    const b = makeBoard({ promotions: [P0, P1] });
    expect(() => b.place([7, 0], { kind: "pawn", player: 0 })).toThrow(/plano/i);
    expect(() => b.place([0, 0], { kind: "pawn", player: 1 })).toThrow(/plano/i);
  });
  it("setPromotions rejeita plano que ficaria sobre peão", () => {
    const b = makeBoard();
    b.place([1, 0], { kind: "pawn", player: 0 });
    b.place([6, 7], { kind: "pawn", player: 1 });
    expect(() =>
      b.setPromotions([{ axis: 1, value: 0 }, { axis: 1, value: 7 }])
    ).toThrow(/plano/i);
    // planos válidos continuam aceitos e o estado não muda no erro
    expect(b.promotions[0]).toBeNull();
    b.setPromotions([{ axis: 1, value: 4 }, { axis: 1, value: 4 }]);
    expect(b.promotions[1]).toEqual({ axis: 1, value: 4 });
  });
  it("peão não se afasta do plano (só avança em direção ou lateral)", () => {
    const b = makeBoard({ promotions: [P0, P1] });
    b.place([3, 0], { kind: "pawn", player: 0 }); // em direção +eixo0
    const mvs = movesAt(b, [3, 0]);
    expect(mvs.some((m) => m.to[0] === 4)).toBe(true);
    expect(mvs.some((m) => m.to[0] < 3)).toBe(false); // nunca afastar-se
  });
  it("peão em direção -eixo0 só avança para valores menores ou iguais", () => {
    const b = makeBoard({ promotions: [P0, P1], currentPlayer: 1 });
    b.place([5, 0], { kind: "pawn", player: 1 }); // em direção -eixo0 (plano 0)
    for (const m of movesAt(b, [5, 0])) {
      expect(m.to[0] <= 5).toBe(true);
    }
  });
  it("duplo passo não cruza o plano", () => {
    const b = makeBoard({
      d: 2,
      n: 10,
      promotions: [{ axis: 0, value: 5 }, { axis: 0, value: 0 }],
    });
    b.place([4, 0], { kind: "pawn", player: 0 });
    const keys = movesAt(b, [4, 0]).map((m) => m.to.join("_"));
    expect(keys).toContain("5_0");
    expect(keys).not.toContain("6_0");
    expect(keys).toHaveLength(1);
  });
  it("turno avança na turnOrder e volta ao início", () => {
    const b = makeBoard({ promotions: [P0, P1] });
    b.place([1, 0], { kind: "rook", player: 0 });
    b.place([1, 1], { kind: "rook", player: 1 });
    expect(b.currentPlayer).toBe(0);
    b.move([1, 0], [2, 0]);
    expect(b.currentPlayer).toBe(1);
    b.move([1, 1], [2, 1]);
    expect(b.currentPlayer).toBe(0);
  });
  it("turno respeita turnOrder customizada", () => {
    const b = new Board(
      {
        dimensions: 2,
        sizes: [8, 8],
        numPlayers: 3,
        promotions: [P0, P1, { axis: 0, value: 7 }],
        turnOrder: [2, 1, 0],
      },
      2
    );
    b.place([1, 0], { kind: "rook", player: 2 });
    expect(b.currentPlayer).toBe(2);
    b.move([1, 0], [2, 0]);
    expect(b.currentPlayer).toBe(1);
    b.place([3, 0], { kind: "rook", player: 1 });
    b.move([3, 0], [4, 0]);
    expect(b.currentPlayer).toBe(0);
  });
  it("só o jogador do turno pode mover", () => {
    const b = makeBoard({ promotions: [P0, P1] });
    b.place([1, 0], { kind: "rook", player: 1 });
    expect(() => b.move([1, 0], [2, 0])).toThrow(/ilegal/i);
  });
});

// ---------- VALIDAÇÃO ----------
describe("Validação", () => {
  it("mover peça de player fora do turno lança erro", () => {
    const b = makeBoard({ promotions: [P0, P1] });
    b.place([3, 3], { kind: "rook", player: 1 });
    expect(() => b.move([3, 3], [3, 4])).toThrow(/ilegal/i);
  });
  it("rook não pula: além da peça é ilegal", () => {
    const b = makeBoard({ promotions: [P0, P1] });
    b.place([3, 3], { kind: "rook", player: 0 });
    b.place([4, 3], { kind: "rook", player: 1 });
    expect(() => b.move([3, 3], [5, 3])).toThrow(/ilegal/i);
    b.move([3, 3], [4, 3]);
    expect(b.get([4, 3])?.kind).toBe("rook");
    expect(b.get([4, 3])?.player).toBe(0);
    expect(b.get([3, 3])).toBeNull();
  });
  it("alternância de turnos", () => {
    const b = standard2D();
    expect(b.currentPlayer).toBe(0);
    b.move([1, 4], [2, 4]);
    expect(b.currentPlayer).toBe(1);
    b.move([6, 4], [5, 4]);
    expect(b.currentPlayer).toBe(0);
  });
  it("standard2D tem 32 peças", () => {
    const b = standard2D();
    const count = Object.keys(b.snapshot().cells).length;
    expect(count).toBe(32);
  });
  it("snapshot serializa e restaura estado", () => {
    const b = standard2D();
    b.move([1, 4], [2, 4]);
    const restored = Board.fromSnapshot(b.snapshot());
    expect(restored.currentPlayer).toBe(1);
    expect(restored.get([2, 4])!.kind).toBe("pawn");
    expect(restored.get([2, 4])!.player).toBe(0);
    expect(restored.get([1, 4])).toBeNull();
  });
});
