import type { Board } from "./board";
import { developmentPlan } from "./development";
import { attackAfterMove } from "./moves";
import { structurePlan } from "./pawn-structure";
import { kingUnderAttack, pieceAttacks, playersInCheck } from "./rules";
import { centralSquares } from "./strategy";
import type { Move, Piece } from "./types";

export const BOT_STYLES = {
  equilibrado: { label: "Equilibrado", description: "Usa as prioridades habituais do nível." },
  agressivo: { label: "Agressivo", description: "Prefere xeques diretos, capturas e rupturas de peões." },
  defensivo: { label: "Defensivo", description: "Prefere proteger peças ameaçadas, apoiar peões e fazer roque." },
  posicional: { label: "Posicional", description: "Valoriza mobilidade, casas centrais e postos avançados." },
  cooperativo: { label: "Cooperativo", description: "Apoia peões em avanço e socorre aliados antes da vez deles." },
} as const;
export type BotStyle = keyof typeof BOT_STYLES;

export function isBotStyle(value: unknown): value is BotStyle {
  return typeof value === "string" && Object.hasOwn(BOT_STYLES, value);
}

// As preferências só comparam alternativas na raiz. Deixe a defesa de
// xeques e a conversão do final de dama a cargo da busca comum.
export function stylePlan(board: Board, style: Exclude<BotStyle, "equilibrado">) {
  const player = board.currentPlayer;
  const pieces = [...board.iterPieces()].filter(([, p]) => p.player >= 0 && !board.inertPlayers.has(p.player));
  if (pieces.length <= 3 || pieces.length > 64 || playersInCheck(board).some(p => board.allied(p, player))) return;

  const structure = structurePlan(board, style === "agressivo" ? "ruptura" :
    style === "posicional" ? "postos" : style === "cooperativo" && board.teams ? "parceria" : "apoio");
  const develop = style === "agressivo" ? undefined :
    developmentPlan(board, centralSquares(board), style === "posicional" ? "mobilidade" : "peoes");
  const kings = pieces.filter(([, p]) => p.kind === "king" && !board.allied(player, p.player));
  const threatened = style === "defensivo" ? pieces.filter(([pos, p]) =>
    p.player === player && p.kind !== "king" && kingUnderAttack(board, player, pos)).slice(0, 8) : [];

  return (move: Move, piece: Piece) => {
    let bonus = (structure?.(move, piece) ?? 0) + (develop?.(move, piece) ?? 0);
    if (style === "agressivo") {
      const after = attackAfterMove(board, piece, move);
      if (kings.some(([pos]) => pieceAttacks(board, piece, move.to, pos, after))) bonus += 0.24;
      if (move.captures) bonus += 0.10;
    }
    if (style === "defensivo") {
      if (move.castling) bonus += 0.24;
      const after = attackAfterMove(board, piece, move);
      for (const [pos, ally] of threatened) {
        if (!kingUnderAttack(board, player, piece === ally ? move.to : pos, after)) bonus += 0.18;
        else if (piece !== ally && !pieceAttacks(board, piece, move.from, pos) &&
            pieceAttacks(board, piece, move.to, pos, after)) bonus += 0.12;
      }
    }
    return Math.max(-0.35, Math.min(0.35, bonus));
  };
}
