import {
  hasDeepSearch, isBotBudget, isBotStyle, isStrategistNodeLimit, parseBotLevel, type ReserveBotConfig,
} from "../../core/src/bots";
import type { TimeControl } from "../../core/src/types";
import type { GamePlayer, GameRecord, UserRecord } from "./types";

export const MAX_NO_SHOW_MINUTES = 30 * 24 * 60;
const MINUTE = 60_000;

export function defaultNoShowMs(control: TimeControl): number {
  if (control.kind === "perMove") return 3 * control.baseMs;
  if (control.kind === "none") return 72 * 60 * MINUTE;
  const grace = control.kind === "hourglass"
    ? control.baseMs : control.baseMs / 4 + control.incrementMs + control.delayMs;
  return Math.min(24 * 60 * MINUTE, Math.max(2 * MINUTE, grace));
}

export function noShowDeadline(
  game: Pick<GameRecord, "championshipId" | "championshipModel" | "status" | "startedAt" | "scheduledAt" |
    "createdAt" | "time" | "players" | "invitations">,
  minutes: number | null | undefined,
): number | null {
  if (!game.championshipId || game.championshipModel || game.status === "finished" || minutes === null) return null;
  const start = game.status === "active" ? game.startedAt : game.scheduledAt;
  if (!start) return null;
  let from = Math.max(Date.parse(start), Date.parse(game.createdAt));
  if (game.status === "pre") {
    for (const slot of game.players) {
      if (slot.userId || slot.guestName || slot.reserveTakenOver) continue;
      const invitation = game.invitations.find(inv => inv.slot === slot.id);
      if (!invitation) return null;
      const sentAt = Date.parse(invitation.invitedAt);
      if (Number.isFinite(sentAt)) from = Math.max(from, sentAt);
    }
  }
  return Number.isFinite(from)
    ? from + (minutes === undefined ? defaultNoShowMs(game.time.control) : minutes * MINUTE)
    : null;
}

export function playerHasEntered(slot: GamePlayer): boolean {
  return !!(slot.enteredAt || slot.botLevel);
}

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

/** Sem adversário em jogo, os reservas do campeonato ficam sem jogador para executar os lances. */
export function championshipWithoutPlayers(
  game: Pick<GameRecord, "championshipId" | "championshipModel" | "status" | "players" | "time" | "eliminated">,
  replacing?: number,
): boolean {
  if (!game.championshipId || game.championshipModel || game.status === "finished") return false;
  const inPlay = game.players.filter(p => !game.time.flagged[p.id] && !game.eliminated.includes(p.id));
  return inPlay.length > 0 && inPlay.every(p => p.reserveTakenOver || p.id === replacing);
}

export function callReserveForVacancy(
  game: GameRecord, slot: number, now: number, reason: "vacancy" | "absence" = "vacancy",
): void {
  const invitation = game.invitations.find(inv => inv.slot === slot);
  const player = game.players[slot];
  player.userId = invitation?.userId ?? null;
  player.guestName = invitation ? invitation.guestName ?? null : "Bot reserva";
  player.mergedAccount = invitation?.guestName ? true : undefined;
  installVacancyReserve(game, slot, now, reason);
  game.invitations = game.invitations.filter(inv => inv.slot !== slot);
}

export function installVacancyReserve(
  game: GameRecord, slot: number, now: number, reason: "vacancy" | "absence" = "vacancy",
): void {
  const player = game.players[slot];
  player.reserveCalled = true;
  player.reserveTakenOver = true;
  game.time.reservePaused ??= game.players.map(() => false);
  game.time.reservePaused[slot] = true;
  game.time.remainingMs[slot] = 0;
  const n = game.time.movesMade.reduce((total, count) => total + count, 0) + 1;
  game.history.push({ type: "reserve", player: slot, n, reason, at: new Date(now).toISOString() });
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
