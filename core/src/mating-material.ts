import type { Board } from "./board";
import type { PieceKind, Position } from "./types";

export function squareColor(pos: Position): number {
  return pos.reduce((sum, x) => sum + x, 0) % 2;
}

/** Contra um rei isolado, um rei atacante deixa livre pelo menos uma
 * face do cubo de fugas. Veja a demonstração em docs/mates-minimos.md.
 * Retorna true também nos casos inconclusivos e nas variantes. */
export function hasMatingMaterial(d: number, kinds: readonly PieceKind[]): boolean {
  let coverage = 0;
  let onlyMinor = true;
  for (const kind of kinds) {
    if (kind !== "bishop" && kind !== "knight") onlyMinor = false;
    switch (kind) {
      case "rook":
      case "knight":
      case "bishop":
        coverage += d - 1;
        break;
      case "unicorn":
        coverage += d === 4 ? 3 : 1;
        break;
      case "balloon":
        coverage += 1;
        break;
      default:
        return true;
    }
  }
  if (d === 2 && kinds.includes("rook")) return true;
  // Bispos e cavalos só cobrem uma cor cada. Em 4D há quatro casas por cor.
  if (d === 4 && onlyMinor && kinds.length < 4) return false;
  return coverage >= 2 ** (d - 1);
}

/** O adversário pode obstruir as próprias fugas. Só use o limite
 * dimensional quando um dos dois jogadores tiver apenas o rei. */
export function insufficientMaterial(board: Board, activeKings: number): boolean {
  const kinds: PieceKind[] = [];
  let owner: number | undefined;
  let mixed = false;
  let kings = 0;
  let obstacles = false;
  let bishopColor: number | undefined;
  let sameColor = true;
  for (const [pos, piece] of board.iterPieces()) {
    if (piece.kind === "wall" || board.inertPlayers.has(piece.player)) {
      obstacles = true;
      continue;
    }
    if (piece.kind === "king") {
      kings++;
      continue;
    }
    if (board.numPlayers > 2 || obstacles) return false;
    owner ??= piece.player;
    if (owner !== piece.player) mixed = true;
    kinds.push(piece.kind);
    if (piece.kind === "bishop") {
      const color = squareColor(pos);
      bishopColor ??= color;
      if (bishopColor !== color) sameColor = false;
    } else {
      sameColor = false;
      if (mixed || hasMatingMaterial(board.d, kinds)) return false;
    }
  }
  if (kings !== activeKings) return false;
  if (!kinds.length) return true;
  if (obstacles || kings !== 2) return false;
  return sameColor || (!mixed && !hasMatingMaterial(board.d, kinds));
}
