import { describe, it, expect } from "vitest";
import {
  Board,
  isWall,
  NO_PLAYER,
  type Position,
  type PromotionPlane,
} from "../index";
import { isInCheck, kingUnderAttack } from "../rules";

function makeBoard(
  opts: { d?: number; n?: number; numPlayers?: number; currentPlayer?: number; promotions?: (PromotionPlane | null)[] } = {}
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

/** Tabuleiro 2D com peões e planos prontos para teste de captura lateral. */
function pawnBoard(): Board {
  const b = makeBoard({
    d: 2,
    n: 8,
    numPlayers: 2,
    currentPlayer: 0,
    promotions: [
      { axis: 0, value: 7 },
      { axis: 0, value: 0 },
    ],
  });
  b.place([1, 3], { kind: "pawn", player: 0 });
  b.place([2, 4], { kind: "pawn", player: 1 });
  return b;
}

describe("Parede (peça imóvel, sem dono, bloqueia caminhos)", () => {
  it("isWall e NO_PLAYER", () => {
    expect(isWall({ kind: "wall", player: -1 })).toBe(true);
    expect(isWall({ kind: "rook", player: 0 })).toBe(false);
    expect(isWall(null)).toBe(false);
    expect(NO_PLAYER).toBe(-1);
  });

  it("place: parede exige player -1", () => {
    const b = makeBoard();
    expect(() => b.place([3, 3], { kind: "wall", player: 0 })).toThrow();
    b.place([3, 3], { kind: "wall", player: -1 });
    expect(isWall(b.get([3, 3]))).toBe(true);
    // Peça comum com player -1 é rejeitada.
    expect(() => b.place([4, 4], { kind: "rook", player: -1 })).toThrow();
    // Casa ocupada por parede continua ocupada.
    expect(() => b.place([3, 3], { kind: "rook", player: 0 })).toThrow();
  });

  it("parede não se move", () => {
    const b = makeBoard();
    b.place([3, 3], { kind: "wall", player: -1 });
    expect(b.legalMoves([3, 3])).toHaveLength(0);
    // board.move a partir de parede é ilegal.
    expect(() => b.move([3, 3], [4, 3])).toThrow();
  });

  it("deslizante para na parede (sem captura, sem passar)", () => {
    const b = makeBoard({ d: 2, n: 10, currentPlayer: 0 });
    b.place([2, 2], { kind: "rook", player: 0 });
    b.place([5, 2], { kind: "wall", player: -1 });
    b.place([7, 2], { kind: "knight", player: 1 });
    const mv = b.legalMoves([2, 2]);
    const to = (m: { to: Position }) => m.to.join("_");
    expect(mv.some((m) => to(m) === "5_2")).toBe(false); // não pisa na parede
    expect(mv.some((m) => to(m) === "6_2")).toBe(false); // não passa além
    expect(mv.some((m) => to(m) === "7_2")).toBe(false); // nem captura além
    expect(mv.some((m) => to(m) === "4_2")).toBe(true); // segue antes dela
  });

  it("bispo/diagonais também param na parede", () => {
    const b = makeBoard({ d: 2, n: 10, currentPlayer: 0 });
    b.place([2, 2], { kind: "bishop", player: 0 });
    b.place([4, 4], { kind: "wall", player: -1 });
    const mv = b.legalMoves([2, 2]);
    const to = (m: { to: Position }) => m.to.join("_");
    expect(mv.some((m) => to(m) === "4_4")).toBe(false);
    expect(mv.some((m) => to(m) === "5_5")).toBe(false);
    expect(mv.some((m) => to(m) === "3_3")).toBe(true);
  });

  it("rei e cavalo não movem sobre a parede", () => {
    const b = makeBoard({ d: 2, n: 8, currentPlayer: 0 });
    b.place([3, 3], { kind: "king", player: 0 });
    b.place([4, 3], { kind: "wall", player: -1 });
    const king = b.legalMoves([3, 3]);
    expect(king.some((m) => m.to.join("_") === "4_3")).toBe(false);

    const b2 = makeBoard({ d: 2, n: 8, currentPlayer: 0 });
    b2.place([3, 3], { kind: "knight", player: 0 });
    b2.place([4, 5], { kind: "wall", player: -1 }); // salto {1,2}
    const knight = b2.legalMoves([3, 3]);
    expect(knight.some((m) => m.to.join("_") === "4_5")).toBe(false);
  });

  it("peão: avanço bloqueado e captura lateral impedida pela parede", () => {
    // Avanço: parede na casa à frente (eixo 0 = direção da promoção).
    const b = pawnBoard();
    b.place([2, 3], { kind: "wall", player: -1 });
    const mv = b.legalMoves([1, 3]);
    expect(mv.some((m) => m.to.join("_") === "2_3")).toBe(false);

    // Captura lateral: parede no lugar do peão inimigo.
    const b2 = pawnBoard();
    b2.take([2, 4]);
    b2.place([2, 4], { kind: "wall", player: -1 });
    const mv2 = b2.legalMoves([1, 3]);
    expect(mv2.some((m) => m.to.join("_") === "2_4")).toBe(false);
  });

  it("parede não ataca (rei atrás da parede continua em segurança)", () => {
    const b = makeBoard({ d: 2, n: 8, numPlayers: 2, currentPlayer: 0 });
    b.place([0, 0], { kind: "rook", player: 1 });
    b.place([1, 0], { kind: "wall", player: -1 });
    b.place([4, 0], { kind: "king", player: 0 });
    expect(kingUnderAttack(b, 0, [4, 0])).toBe(false);
    expect(isInCheck(b, 0)).toBe(false);
    // Sem a parede, a torre ataca o rei na mesma linha.
    const b2 = makeBoard({ d: 2, n: 8, numPlayers: 2, currentPlayer: 0 });
    b2.place([0, 0], { kind: "rook", player: 1 });
    b2.place([4, 0], { kind: "king", player: 0 });
    expect(kingUnderAttack(b2, 0, [4, 0])).toBe(true);
  });

  it("parede bloqueia linha de ataque de qualquer lado", () => {
    // Torre inimiga atrás da parede NÃO ataca; de outro eixo, sim.
    const b = makeBoard({ d: 2, n: 8, numPlayers: 2, currentPlayer: 0 });
    b.place([0, 4], { kind: "rook", player: 1 });
    b.place([1, 4], { kind: "wall", player: -1 });
    b.place([3, 4], { kind: "king", player: 0 });
    expect(kingUnderAttack(b, 0, [3, 4])).toBe(false);
    // A torre ainda ataca em outra direção (linha z=4 fora da parede? não:
    // a parede está em x=1 z=4 → a linha horizontal está cortada; o eixo
    // vertical (z) a partir de (0,4) ataca (3,4)? Não — colunas diferentes.
    // Use uma segunda torre em (3,0) para confirmar que o ataque normal segue.
    b.place([3, 0], { kind: "rook", player: 1 });
    expect(kingUnderAttack(b, 0, [3, 4])).toBe(true);
  });

  it("parede em snapshot round-trip", () => {
    const b = makeBoard();
    b.place([3, 3], { kind: "wall", player: -1 });
    b.place([4, 4], { kind: "rook", player: 0 });
    const b2 = Board.fromSnapshot(b.snapshot());
    expect(isWall(b2.get([3, 3]))).toBe(true);
    expect(b2.get([3, 3])?.player).toBe(-1);
    expect(b2.get([4, 4])?.kind).toBe("rook");
  });
});
