import { VARIANT_ALIASES, VARIANT_KINDS, VARIANT_PIECES, type PieceFamily, type PieceKind } from "@core";

export const pieceOptions: {
  kind: PieceKind; label: string; minDim: number; description?: string; family?: PieceFamily; symbol?: string; aliases?: string;
}[] = [
  { kind: "king", label: "Rei", minDim: 2 },
  { kind: "queen", label: "Rainha", minDim: 2 },
  { kind: "rook", label: "Torre", minDim: 2 },
  { kind: "bishop", label: "Bispo", minDim: 2 },
  { kind: "knight", label: "Cavalo", minDim: 2 },
  { kind: "amazon", label: "Amazona", minDim: 2 },
  { kind: "pawn", label: "Peão", minDim: 2 },
  { kind: "unicorn", label: "Unicórnio", minDim: 3 },
  { kind: "balloon", label: "Balão", minDim: 4 },
  { kind: "wall", label: "Parede", minDim: 2, description: "Bloqueia a casa e não pode ser capturada." },
  ...VARIANT_KINDS.map((kind) => ({ kind, minDim: 2, ...VARIANT_PIECES[kind], aliases: VARIANT_ALIASES[kind] })),
];

export const AXIS_LABELS = ["X", "Z", "Y", "W"];
