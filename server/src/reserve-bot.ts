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

const vacancyReserve: ReserveBotConfig = { level: "tatico" };

export function effectiveReserveBot(game: Pick<GameRecord, "reserveBot" | "players">): ReserveBotConfig | null {
  return game.reserveBot ?? (game.players.some(slot => slot.reserveCalled) ? vacancyReserve : null);
}

export function canCallReserve(game: GameRecord, slot: number): boolean {
  if (game.status !== "pre" || !game.championshipId || game.championshipModel) return false;
  const player = game.players[slot];
  if (!player || player.userId !== null || player.guestName !== null || player.reserveTakenOver) return false;
  const source = game.fixture?.sources[slot];
  return typeof source !== "object" || game.invitations.some(inv => inv.slot === slot);
}

export function callReserveForVacancy(game: GameRecord, slot: number, now: number): void {
  const invitation = game.invitations.find(inv => inv.slot === slot);
  const player = game.players[slot];
  player.userId = invitation?.userId ?? null;
  player.guestName = invitation ? invitation.guestName ?? null : "Bot reserva";
  player.mergedAccount = invitation?.guestName ? true : undefined;
  installVacancyReserve(game, slot, now);
  game.invitations = game.invitations.filter(inv => inv.slot !== slot);
}

export function installVacancyReserve(game: GameRecord, slot: number, now: number): void {
  const player = game.players[slot];
  player.reserveCalled = true;
  player.reserveTakenOver = true;
  game.time.reservePaused ??= game.players.map(() => false);
  game.time.reservePaused[slot] = true;
  game.time.remainingMs[slot] = 0;
  game.history.push({ type: "reserve", player: slot, n: 1, reason: "vacancy", at: new Date(now).toISOString() });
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
