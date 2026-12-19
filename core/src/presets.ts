import { Board } from "./board";
import { VARIANT_KINDS } from "./piece-catalog";
import { isSquareAttacked } from "./rules";
import { NO_PLAYER, type PieceKind } from "./types";

export const RANDOM_2D_PRESETS = {
  chess960: { name: "Xadrez 960", rows: 8, description: "Formação clássica sorteada a cada partida." },
  "chess960-expanded": {
    name: "960 expandido", rows: 12,
    description: "Sorteia três vagas da fileira de fundo entre as peças clássicas e as variantes 2D.",
  },
  "chess960-pawns": {
    name: "960 com peões aleatórios", rows: 12,
    description: "As peças do 960 expandido e os oito peões são embaralhados nas duas primeiras fileiras.",
  },
} as const;

export type Random2DPreset = keyof typeof RANDOM_2D_PRESETS;

export function isRandom2DPreset(value: unknown): value is Random2DPreset {
  return typeof value === "string" && Object.hasOwn(RANDOM_2D_PRESETS, value);
}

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

function shuffle<T>(items: T[], random: () => number): T[] {
  for (let i = items.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [items[i], items[j]] = [items[j], items[i]];
  }
  return items;
}

export function random2D(preset: Random2DPreset, duckChess = false, random = Math.random): Board {
  const { rows } = RANDOM_2D_PRESETS[preset];
  const pawns: PieceKind[] = Array(8).fill("pawn");
  const pool: PieceKind[] = ["queen", "knight", "amazon", ...VARIANT_KINDS];
  for (let attempt = 0; attempt < 512; attempt++) {
    const rear: (PieceKind | undefined)[] = Array(8).fill(undefined);
    rear[2 * Math.floor(random() * 4)] = "bishop";
    rear[2 * Math.floor(random() * 4) + 1] = "bishop";
    const remaining = rear.flatMap((kind, file) => kind ? [] : [file]);
    const other: PieceKind[] = preset === "chess960"
      ? ["knight", "knight", "queen"]
      : shuffle([...pool], random).slice(0, 3);
    shuffle(remaining, random).slice(0, 3).forEach((file, i) => { rear[file] = other[i]; });
    const royal: PieceKind[] = ["rook", "king", "rook"];
    const army = rear.map(kind => kind ?? royal.shift()!);
    const formation = [...army, ...pawns];
    if (preset === "chess960-pawns") shuffle(formation, random);
    const board = new Board({
      dimensions: 2, sizes: [rows, 8], duckChess, numPlayers: 2,
      promotions: [{ axis: 0, value: rows - 1 }, { axis: 0, value: 0 }],
      promotionOptions: [["queen", "rook", "bishop", "knight"], ["queen", "rook", "bishop", "knight"]],
      turnOrder: [0, 1],
    });
    formation.forEach((kind, i) => {
      const row = Math.floor(i / 8), file = i % 8;
      board.place([row, file], { kind, player: 0 });
      board.place([rows - 1 - row, file], { kind, player: 1 });
    });
    // O reflexo no eixo de avanço preserva os ataques, portanto basta testar um lado.
    const safe = () => [...board.iterPieces(1)].every(([position]) => !isSquareAttacked(board, position, 0));
    if (safe()) return board;
    if (preset !== "chess960") {
      const files = shuffle([0, 1, 2, 3, 4, 5, 6, 7], random).slice(0, 6);
      const row = rows / 2 - 2 - Math.floor(random() * 2);
      for (const file of files) {
        board.place([row, file], { kind: "wall", player: NO_PLAYER });
        board.place([rows - 1 - row, file], { kind: "wall", player: NO_PLAYER });
        if (safe()) return board;
      }
    }
  }
  throw new Error("Não foi possível sortear uma formação sem ameaças iniciais. Tente novamente.");
}
