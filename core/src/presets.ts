import { Board } from "./board";
import { PieceKind } from "./types";

const BACK_ROW: readonly PieceKind[] = [
  "rook",
  "knight",
  "bishop",
  "queen",
  "king",
  "bishop",
  "knight",
  "rook",
];

/**
 * Xadrez 2D tradicional 8x8, com 2 jogadores.
 *
 * Eixo 0 = fileira (0..7), eixo 1 = coluna (0..7).
 * - Player 0: fileira 0 (peças de fundo) e 1 (peões), avançando em
 *   +eixo 0; promove no plano `eixo 0 = 7`.
 * - Player 1: fileira 7 (peças de fundo) e 6 (peões), avançando em
 *   -eixo 0; promove no plano `eixo 0 = 0`.
 *
 * Para 3 ou mais jogadores, o criador posiciona as peças na tela de
 * configuração (o tabuleiro nasce vazio) e define o plano de promoção
 * de cada um.
 */
export function standard2D(duckChess = false): Board {
  const b = new Board({
    dimensions: 2,
    duckChess,
    sizes: [8, 8],
    numPlayers: 2,
    promotions: [
      { axis: 0, value: 7 },
      { axis: 0, value: 0 },
    ],
    turnOrder: [0, 1],
  });
  for (let col = 0; col < 8; col++) {
    b.place([0, col], { kind: BACK_ROW[col], player: 0 });
    b.place([1, col], { kind: "pawn", player: 0 });
    b.place([6, col], { kind: "pawn", player: 1 });
    b.place([7, col], { kind: BACK_ROW[col], player: 1 });
  }
  return b;
}
