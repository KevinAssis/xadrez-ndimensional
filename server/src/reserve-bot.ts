import {
  hasDeepSearch, isBotBudget, isBotStyle, isStrategistNodeLimit, parseBotLevel, type ReserveBotConfig,
} from "../../core/src/bots";
import type { GameRecord, UserRecord } from "./types";

export function parseReserveBot(value: unknown): ReserveBotConfig | null {
  if (value === null) return null;
  if (!value || typeof value !== "object") throw new Error("Configuração do bot reserva inválida.");
  const { level: rawLevel, style, thinkMs, maxNodes } = value as Record<string, unknown>;
  const level = parseBotLevel(rawLevel);
  if (!level) throw new Error("Nível de bot inválido.");
  if (style !== undefined && (!hasDeepSearch(level) || !isBotStyle(style))) {
    throw new Error("Escolha um estilo válido para os níveis 4 e 5.");
  }
  if (thinkMs !== undefined && !isBotBudget(thinkMs)) {
    throw new Error("Informe um tempo de 0,1 a 60 segundos em passos de 0,05 s.");
  }
  if (maxNodes !== undefined && (!hasDeepSearch(level) || !isStrategistNodeLimit(maxNodes))) {
    throw new Error("Limite de busca inválido.");
  }
  return { level, style, thinkMs, maxNodes };
}

export function readReserveBot(value: unknown): ReserveBotConfig | null {
  try {
    return parseReserveBot(value);
  } catch {
    return null;
  }
}

/** A conexão de uma conta que perdeu por tempo fica fora da fila inteira da partida. */
export function canRunReserve(
  game: Pick<GameRecord, "players" | "time" | "eliminated">,
  user: Pick<UserRecord, "id">,
  trustedSharedPC: boolean,
): boolean {
  const owned = game.players.filter(slot => slot.userId === user.id);
  if (owned.some(slot => slot.reserveTakenOver || game.time.flagged[slot.id])) return false;
  if (owned.some(slot => !slot.botLevel && !game.eliminated.includes(slot.id))) return true;
  return owned.length === 0 && trustedSharedPC;
}
