import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import cors from "cors";
import { androidApkRouter } from "./android-apk";
import express, { type Request, type Response } from "express";
import {
  Board,
  standard2D,
  isRandom2DPreset,
  random2D,
  applyMoveTime,
  hasFlagged,
  isDailyClockPause,
  MAX_TIME_MS,
  MIN_BASE_MS,
  newTimeState,
  playersInCheck,
  settleTime,
  NO_PLAYER,
  PROMOTION_KINDS,
  PIECE_KINDS,
  type HistoryRemoval,
  type PieceKind,
  type Position,
  type PromotionPlane,
  type TimeControl,
} from "../../core/src/index";
import { normalizeTeams } from "../../core/src/board";
import { championships, getGameRetention, initStorage, loadState, saveState } from "./storage";
import {
  hasDeepSearch, isBotStyle, parseBotLevel, isBotBudget,
  isStrategistNodeLimit, type BotMove,
} from "../../core/src/bots";
import {
  championshipStandings, eliminationRounds, matchPermutations, reserveMatchTime,
  scheduledChampionshipSlots, scheduledPlayers,
} from "./championship";
import { BotDispatcher } from "./bot-dispatch";
import { transferChampionship, transferGame } from "./account-transfer";
import {
  callReserveForVacancy, canCallReserve, championshipWithoutPlayers, defaultNoShowMs, effectiveReserveBot,
  installVacancyReserve, MAX_NO_SHOW_MINUTES, noShowDeadline, parseReserveBot, playerHasEntered,
} from "./reserve-bot";
import { CLASSIC_PROMOTIONS, isClassicalStart, STOCKFISH_SETUP_ERROR, supportsStockfishStart } from "../../core/src/stockfish";
import { attachWs, notify } from "./ws";
import {
  applyMoveOutcome,
  checkEnd,
  eliminatePlayer,
  nextPlayer,
  pushEndHistory,
  recordResult,
  resolveGame,
  syncInert,
} from "../../core/src/engine";
import { parseRules } from "./rules";
import {
  CHAT_MAX_MESSAGES,
  isPlayerOutlineColor,
  isRetentionHours,
  type Championship,
  type ChampionshipBatch,
  type ChampionshipScoring,
  type FixtureSetup,
  type QueuedFixture,
  type ChampionshipFixture,
  type FixtureSource,
  type ChatMessage,
  type GamePlayer,
  type GameRecord,
  type GameRetention,
  type GameStatus,
  type Invitation,
  type TemplatePiece,
  type TemplateRecord,
  type TransferOffer,
  type UserRecord,
} from "./types";

const MAX_PLAYERS = 24;
// ---------- Usuários ----------

const users = new Map<string, UserRecord>();

function hashPassword(password: string): {
  passwordHash: string;
  salt: string;
} {
  const salt = crypto.randomBytes(16).toString("hex");
  const passwordHash = crypto
    .scryptSync(password, salt, 32)
    .toString("hex");
  return { passwordHash, salt };
}

function verifyPassword(
  password: string,
  record: { passwordHash: string; salt: string }
): boolean {
  const candidate = crypto.scryptSync(password, record.salt, 32).toString("hex");
  return crypto.timingSafeEqual(
    Buffer.from(candidate, "hex"),
    Buffer.from(record.passwordHash, "hex")
  );
}

/** Admin fixo: sempre existe (criado no boot se ausente) e tem permissão
 * de criador sobre todos os jogos e templates globais. */
const ADMIN_NAME = "admin";
const ADMIN_PASSWORD = "admin";

function isRootAdmin(u: UserRecord): boolean {
  return u.name.toLowerCase() === ADMIN_NAME;
}

function isAdmin(u: UserRecord): boolean {
  return isRootAdmin(u) || u.admin === true;
}

function findUserFromReq(req: Request): UserRecord | null {
  const auth = req.headers["authorization"];
  const token =
    typeof auth === "string" && auth.startsWith("Bearer ")
      ? auth.slice(7).trim()
      : null;
  if (!token) return null;
  for (const u of users.values()) {
    if (u.sessionToken === token) return u;
  }
  return null;
}

function publicUser(record: UserRecord) {
  return {
    id: record.id,
    name: record.name,
    createdAt: record.createdAt,
    isAdmin: isAdmin(record),
    isRootAdmin: isRootAdmin(record),
    suggestPasswordChange: isRootAdmin(record) && record.passwordChanged === false,
  };
}

// ---------- Jogos ----------

const games = new Map<string, GameRecord>();
const botDispatcher = new BotDispatcher(games, users, isAdmin);

// Templates globais de tabuleiro (compartilhados entre todos os usuários).
const templates = new Map<string, TemplateRecord>();
let transfers = new Map<string, TransferOffer>();

// Persistência: salva o estado inteiro em disco (atômico: tmp + rename) a cada mutação.
function persist(): void {
  saveState([...users.values()], [...games.values()], [...templates.values()], [...transfers.values()]);
}

function removeGames(ids: Set<string>, retention?: GameRetention): void {
  if (ids.size === 0 && retention === undefined) return;
  saveState([...users.values()], [...games.values()].filter((g) => !ids.has(g.id)),
    [...templates.values()], [...transfers.values()], retention);
  for (const id of ids) games.delete(id);
  if (ids.size > 0) {
    notify({ type: "games" });
    for (const id of ids) notify({ type: "game", id });
    notify({ type: "invitations" });
  }
}

function expiredGames(retention: GameRetention): Set<string> {
  const now = Date.now();
  const ids = new Set<string>();
  for (const g of games.values()) {
    if (g.status === "active" || g.championshipId) continue;
    const hours = g.status === "pre" ? retention.unstartedHours : retention.finishedHours;
    if (hours === null) continue;
    const since = g.status === "pre"
      ? g.lastUpdatedAt ?? g.createdAt
      : g.finishedAt ?? g.result?.at ?? g.lastUpdatedAt;
    if (now - Date.parse(since) >= hours * 3_600_000) ids.add(g.id);
  }
  return ids;
}

function sweepExpiredGames(): void {
  try {
    removeGames(expiredGames(getGameRetention()));
  } catch (err) {
    console.error("Falha ao excluir jogos expirados:", err);
  }
}

function saveUserRecord(record: UserRecord): void {
  const next = new Map(users);
  next.set(record.id, record);
  saveState([...next.values()], [...games.values()], [...templates.values()], [...transfers.values()]);
  users.set(record.id, record);
}

/** Garante o usuário admin: se ainda não existe, cria "admin"/"admin"
 * (`passwordChanged = false` até trocar a senha). Salvas antigas sem a flag:
 * segue sugerindo a troca só se a senha padrão ainda for válida. */
function ensureAdmin(records: UserRecord[]): { admin: UserRecord; changed: boolean } {
  const existing = records.find(
    (u) => u.name.toLowerCase() === ADMIN_NAME
  );
  if (!existing) {
    const { passwordHash, salt } = hashPassword(ADMIN_PASSWORD);
    const u: UserRecord = {
      id: crypto.randomUUID(),
      name: ADMIN_NAME,
      passwordHash,
      salt,
      createdAt: new Date().toISOString(),
      passwordChanged: false,
    };
    records.push(u);
    console.log(`usuário "${ADMIN_NAME}" criado com a senha padrão`);
    return { admin: u, changed: true };
  }
  if (typeof existing.passwordChanged !== "boolean") {
    // Salva antiga: flag ausente. Normaliza (sugere se a senha padrão vigora).
    existing.passwordChanged = !verifyPassword(ADMIN_PASSWORD, existing);
    return { admin: existing, changed: true };
  }
  return { admin: existing, changed: false };
}

/** Tem a permissão de criador do jogo: o criador em si ou o admin. */
function isGameAdmin(u: UserRecord, g: GameRecord): boolean {
  return u.id === g.creatorId || isAdmin(u);
}

function gameSupportsStockfish(g: GameRecord): boolean {
  return g.board.d === 2 && g.board.numPlayers === 2 && g.board.sizes.every(size => size === 8) &&
    supportsStockfishStart(g.board.snapshot(), g.rules);
}

function championshipSupportsStockfish(championship: Championship, games: GameRecord[]): boolean {
  return games.some(game => game.championshipModel) && games.every(gameSupportsStockfish) &&
    (championship.fixtureBatches ?? []).every(batch => !batch.pending.length ||
      supportsStockfishStart(batch.setup.board, batch.setup.rules));
}

function touch(g: GameRecord, invitationsChanged = false): void {
  const before = g.invitations.length;
  g.lastUpdatedAt = new Date().toISOString();
  pruneInvitations(g);
  persist();
  // Atualiza a tela de todos os clientes abertos (WebSocket).
  notify({ type: "game", id: g.id });
  if (invitationsChanged || before !== g.invitations.length) notify({ type: "invitations" });
}

function playerName(id: string): string {
  const u = users.get(id);
  return u ? u.name : "desconhecido";
}

/** Nome EXIBIDO do slot: em slot de convidado é o nome do convidado (quem
 * joga naquele slot); `userId` é só o dono que joga por ele no mesmo aparelho. */
function playerNameOrEmpty(p: GamePlayer): string {
  if (p.guestName) return p.guestName;
  if (p.userId) return playerName(p.userId);
  return "vazio";
}

function matchPlayerName(p: GamePlayer): string {
  if (!p.reserveTakenOver) return playerNameOrEmpty(p);
  return p.userId ? `Bot reserva de ${playerNameOrEmpty(p)}` : "Bot reserva";
}

function matchWinnerName(g: GameRecord): string | undefined {
  const winner = g.result && "winner" in g.result ? g.result.winner : null;
  if (winner === null || !g.players[winner]) return undefined;
  if (!g.board.teams) return matchPlayerName(g.players[winner]);
  const members = g.players.filter(p => g.board.allied(p.id, winner)).map(matchPlayerName);
  return `Time ${g.board.teams[winner] + 1} (${members.join(", ")})`;
}

/** Slot preenchido por conta OU por convidado (mesmo aparelho). */
function slotOccupied(p: GamePlayer): boolean {
  return p.userId !== null || p.guestName !== null;
}

function isRegisteredPlayer(user: UserRecord, g: GameRecord): boolean {
  return g.players.some((p) => p.userId === user.id);
}

/** Convites obsoletos saem: jogo não está mais em `pre`, slot ocupado/inválido,
 * usuário inexistente ou já inscrito no jogo. Todos os slots preenchidos →
 * nenhuma convite faz sentido. */
function pruneInvitations(g: GameRecord): void {
  if (g.invitations.length === 0) return;
  if (g.status !== "pre" || (g.championshipId && championships.get(g.championshipId)?.cancelledAt)) {
    g.invitations = [];
    return;
  }
  g.invitations = g.invitations.filter((inv) => {
    if (inv.slot < 0 || inv.slot >= g.players.length) return false;
    const p = g.players[inv.slot];
    if (!p || slotOccupied(p)) return false;
    if (users.get(inv.userId) === undefined) return false;
    if (!inv.guestName && g.players.some((x) => x.userId === inv.userId && x.guestName === null)) return false;
    return true;
  });
  if (g.players.every((p) => slotOccupied(p))) g.invitations = [];
}

function parsePromotion(raw: unknown, d: number, sizes: readonly number[]): PromotionPlane | null {
  if (raw === null || raw === undefined) return null;
  if (
    typeof raw !== "object" ||
    raw === null ||
    typeof (raw as Record<string, unknown>).axis !== "number" ||
    typeof (raw as Record<string, unknown>).value !== "number"
  ) {
    throw new Error("promoção deve ser null ou {axis,value}");
  }
  const o = raw as { axis: number; value: number };
  if (
    !Number.isInteger(o.axis) ||
    o.axis < 0 ||
    o.axis >= d ||
    !Number.isInteger(o.value) ||
    o.value < 0 ||
    o.value >= sizes[o.axis]
  ) {
    throw new Error(
      `promoção inválida: eixo em [0,${d - 1}], valor em [0,${sizes[o.axis] - 1}]`
    );
  }
  return { axis: o.axis, value: o.value };
}

/** Promoção sem dimensões do tabuleiro (template sem `d`/`sizes`). */
function parsePromotionLoose(raw: unknown): PromotionPlane | null {
  if (raw === null) return null;
  if (
    typeof raw !== "object" ||
    raw === null ||
    typeof (raw as Record<string, unknown>).axis !== "number" ||
    typeof (raw as Record<string, unknown>).value !== "number"
  ) {
    throw new Error("promoção deve ser null ou {axis,value}");
  }
  const o = raw as { axis: number; value: number };
  if (
    !Number.isInteger(o.axis) ||
    o.axis < 0 ||
    o.axis > 3 ||
    !Number.isInteger(o.value) ||
    o.value < 0
  ) {
    throw new Error("promoção inválida: eixo em [0,3], valor inteiro >= 0");
  }
  return { axis: o.axis, value: o.value };
}

function summary(g: GameRecord) {
  const reserve = effectiveReserveBot(g);
  const deadline = entryDeadline(g);
  return {
    id: g.id,
    name: g.name,
    d: g.board.d,
    sizes: [...g.board.sizes],
    status: g.status,
    championshipId: g.championshipId,
    reserveBot: reserve,
    championshipModel: g.championshipModel,
    generatedMatch: !!g.fixture,
    cancelledAt: g.cancelledAt,
    cancelReason: g.cancelReason,
    entryDeadline: deadline === null ? undefined : new Date(deadline).toISOString(),
    waitingForEntry: waitsForEntry(g, deadline),
    cancelledChampionship: !!(g.championshipId && championships.get(g.championshipId)?.cancelledAt),
    scheduledAt: g.scheduledAt,
    scheduleBlocker: g.scheduledAt && g.status === "pre" ? startBlocker(g) : null,
    duckChess: g.board.duckChess,
    currentPlayer: g.board.currentPlayer,
    numPlayers: g.board.numPlayers,
    promotions: g.board.promotions,
    promotionOptions: g.board.promotionOptions,
    turnOrder: g.board.turnOrder,
    teams: g.board.teams,
    // `serverNow` = agora (relógio do servidor): o client calibra o display
    // (displayMs) com `serverNow - Date.now()` e não trava se os relógios do
    // client e do servidor divergirem (ex.: celular fora de sincronia).
    time: { ...g.time, serverNow: Date.now() },
    creator: { id: g.creatorId, name: playerName(g.creatorId) },
    players: g.players.map((p) => ({
      id: p.id,
      userId: p.userId,
      name: playerNameOrEmpty(p),
      guestName: p.guestName,
      entered: playerHasEntered(p),
      botLevel: p.botLevel ?? null,
      reserved: g.invitations.some(inv => inv.slot === p.id),
      reserveBotLevel: reserve?.level ?? null,
      reserveCalled: p.reserveCalled === true,
      canCallReserve: canCallReserve(g, p.id) && !championshipWithoutPlayers(g, p.id),
      canCancelForReserve: canCallReserve(g, p.id) && championshipWithoutPlayers(g, p.id),
      reserveTakenOver: p.reserveTakenOver === true,
      botStyle: p.botStyle ?? null,
      botThinkMs: p.botThinkMs ?? null,
      botNodeLimit: p.botNodeLimit ?? null,
      registered: slotOccupied(p),
      guest: p.guestName !== null,
    })),
    playerColors: g.playerColors,
    playerOutlineColors: g.playerOutlineColors,
    result: g.result,
    drawProposal: g.drawProposal,
    rules: g.rules,
    scores: g.scores,
    eliminated: g.eliminated,
    scoreLog: g.scoreLog,
    lastMover: g.lastMover,
    history: g.history,
    inCheck: playersInCheck(g.board),
    createdAt: g.createdAt,
    startedAt: g.startedAt,
    finishedAt: g.finishedAt,
    lastUpdatedAt: g.lastUpdatedAt,
  };
}

// Próximo jogador ATIVO (não flagado nem eliminado) na turnOrder após `from`.
function nextActiveAfter(g: GameRecord, from: number): number {
  return nextPlayer(g, from);
}

// Vencedor por desistência: próximo ATIVO na turnOrder após quem desistiu
// (em 2p, é o oponente). Sem slot (criador que não se inscreveu):
// vence quem estava na vez.
function resignWinner(g: GameRecord, by: number | null): number {
  if (by === null) return g.board.currentPlayer;
  let winner = by;
  for (let step = 0; step < g.board.numPlayers; step++) {
    winner = nextActiveAfter(g, winner);
    if (!g.board.allied(winner, by)) return winner;
  }
  return g.board.currentPlayer;
}

function cancelChampionshipMatch(g: GameRecord, now: number, time = g.time, cancelReason?: "absence"): void {
  const at = new Date(now).toISOString();
  const previous = { ...g };
  Object.assign(g, {
    status: "finished", cancelledAt: at, cancelReason, finishedAt: at,
    result: null, drawProposal: null, invitations: [], time,
  });
  try {
    touch(g, previous.invitations.length > 0);
  } catch (error) {
    Object.assign(g, previous, { cancelledAt: previous.cancelledAt, cancelReason: previous.cancelReason });
    throw error;
  }
  botDispatcher.invalidate(g.id, g.board.currentPlayer);
}

function entryDeadline(g: GameRecord): number | null {
  const championship = g.championshipId ? championships.get(g.championshipId) : undefined;
  return championship && !championship.cancelledAt ? noShowDeadline(g, championship.noShowMinutes) : null;
}

function waitsForEntry(g: GameRecord, deadline = entryDeadline(g)): boolean {
  if (deadline === null || g.status !== "active") return false;
  const slot = g.players[g.board.currentPlayer];
  return !slot.reserveTakenOver && !playerHasEntered(slot);
}

function recordChampionshipEntry(g: GameRecord, userId: string, now: number): void {
  if (!g.championshipId || g.championshipModel || g.status === "finished") return;
  const entering = g.players.filter(p => p.userId === userId && !p.reserveTakenOver && !playerHasEntered(p));
  if (!entering.length) return;
  if (waitsForEntry(g) && entering.some(p => p.id === g.board.currentPlayer)) g.time.updatedAt = now;
  const at = new Date(now).toISOString();
  for (const p of entering) p.enteredAt = at;
  touch(g);
}

function applyNoShow(g: GameRecord, now: number): void {
  const deadline = entryDeadline(g);
  if (deadline === null || now < deadline) return;
  if (g.status === "pre" && !g.invitations.length && !g.players.some(slotOccupied)) return;
  const inPlay = g.players.filter(p => !p.reserveTakenOver && !g.time.flagged[p.id] && !g.eliminated.includes(p.id));
  const missing = inPlay.filter(p => !playerHasEntered(p));
  if (!missing.length) return;
  if (!inPlay.some(p => !p.botLevel && slotOccupied(p) && playerHasEntered(p))) {
    cancelChampionshipMatch(g, now, g.time, "absence");
    return;
  }

  const previous = { ...g };
  g.players = g.players.map(p => ({ ...p }));
  g.time = structuredClone(g.time);
  g.history = [...g.history];
  const current = g.board.currentPlayer;
  if (g.status === "active" && g.time.control.kind === "hourglass" && !waitsForEntry(g, deadline)) {
    settleTime(g.time, current, now, g.eliminated);
  }
  if (missing.some(p => p.id === current)) g.time.updatedAt = now;
  for (const p of missing) {
    if (g.status === "pre" && !slotOccupied(p)) callReserveForVacancy(g, p.id, now, "absence");
    else installVacancyReserve(g, p.id, now, "absence");
  }
  g.drawProposal = null;
  try {
    touch(g, previous.invitations.length !== g.invitations.length);
  } catch (error) {
    Object.assign(g, previous);
    throw error;
  }
  botDispatcher.invalidate(g.id, current);
}

/**
 * `p` esgotou o tempo (flag): remove do jogo. Se sobrar 1 ativo, ele vence
 * (timeout); senão o turno avança para o próximo ativo e o jogo continua.
 */
function applyFlag(g: GameRecord, p: number, now: number): void {
  const t = g.time;
  if (g.reserveBot && championshipWithoutPlayers(g, p)) {
    const stopped = structuredClone(t);
    settleTime(stopped, p, now, g.board.duckChess || g.board.teams ? g.eliminated : undefined);
    cancelChampionshipMatch(g, now, stopped);
    return;
  }
  settleTime(t, p, now, g.board.duckChess || g.board.teams ? g.eliminated : undefined); // consolida até o zero (hourglass: transfere o resto)
  g.drawProposal = null;
  const slot = g.players[p];
  if (g.reserveBot) {
    slot.reserveTakenOver = true;
    t.reservePaused ??= g.players.map(() => false);
    t.reservePaused[p] = true;
    botDispatcher.invalidate(g.id, p);
    g.history.push({ type: "reserve", player: p, n: t.movesMade.reduce((total, n) => total + n, 0) + 1,
      at: new Date(now).toISOString() });
    touch(g);
    return;
  }
  t.flagged[p] = true;
  const removedPieces: HistoryRemoval[] = [];
  if (g.board.teams || g.rules.victory === "score" || (g.board.duckChess && g.board.numPlayers > 2)) {
    eliminatePlayer(g, p, null, removedPieces);
  }
  const active = g.board.turnOrder.filter((player) => !t.flagged[player] &&
    (!(g.board.duckChess || g.board.teams) || !g.eliminated.includes(player)));
  if (active.length && active.every(player => g.board.allied(player, active[0])) && g.rules.victory === "lastKing") {
    const winner = active[0]!;
    const at = new Date(now).toISOString();
    recordResult(g, { type: "timeout", by: p, winner, at });
  } else {
    g.board.setCurrentPlayer(nextActiveAfter(g, p));
    // score: o fim pode vir por estado (checkEnd); inertes/vez também
    // podem mudar com a flag.
    syncInert(g);
    resolveGame(g, removedPieces);
    checkEnd(g);
  }
  if (removedPieces.length) {
    g.history.push({ type: "flag", by: p, removedPieces, at: new Date(now).toISOString() });
  }
  pushEndHistory(g);
  touch(g);
}

// ---------- Relógio ----------

/**
 * Varre os jogos ativos a cada segundo e aplica o flag de quem esgotou o
 * tempo (funciona mesmo sem cliente aberto). O "display" vivo fica a cargo
 * do cliente (displayMs); o servidor só consolida em fronteiras.
 */
function startClockTick(): void {
  setInterval(() => {
    const now = Date.now();
    for (const g of games.values()) applyNoShow(g, now);
    const due = [...games.values()].filter(g => g.status === "pre" && g.scheduledAt && Date.parse(g.scheduledAt) <= now)
      .sort((a, b) => a.scheduledAt!.localeCompare(b.scheduledAt!));
    for (const g of due) {
      if (!startBlocker(g, now)) startGame(g, now);
    }
    for (const g of games.values()) {
      if (g.status !== "active") continue;
      if (championshipWithoutPlayers(g)) {
        cancelChampionshipMatch(g, now);
        continue;
      }
      const t = g.time;
      if (t.control.kind === "none") continue;
      const cur = g.board.currentPlayer;
      if (t.flagged[cur] || g.players[cur]?.reserveTakenOver || waitsForEntry(g)) continue;
      if (hasFlagged(t, cur, now)) applyFlag(g, cur, now);
    }
    updateElimination(now);
    updateFixtureQueues(now);
  }, 1000);
}

// Parse de controles de tempo (wire = formato TimeControl do core).
function parseMsField(raw: unknown, name: string, min: number, max: number): number {
  if (typeof raw !== "number" || !Number.isInteger(raw) || raw < min || raw > max) {
    throw new Error(`${name} deve ser inteiro em [${min}, ${max}] ms`);
  }
  return raw;
}

function parseTimeControl(raw: unknown): TimeControl {
  if (raw === undefined || raw === null) return { kind: "none" };
  if (typeof raw !== "object") {
    throw new Error("timeControl deve ser um objeto");
  }
  const b = raw as Record<string, unknown>;
  if (b.kind === "none") return { kind: "none" };
  const kind = b.kind;
  if (kind !== "hourglass" && kind !== "perMove" && kind !== "total") {
    throw new Error(
      'timeControl.kind deve ser "none", "hourglass", "perMove" ou "total"'
    );
  }
  const baseMs = parseMsField(b.baseMs, "baseMs", MIN_BASE_MS, MAX_TIME_MS);
  const dailyPause = b.dailyPause ?? undefined;
  if (dailyPause !== undefined && !isDailyClockPause(dailyPause)) {
    throw new Error("A pausa diária exige horários diferentes, em minutos inteiros de 0 a 1439.");
  }
  const pause = dailyPause ? { dailyPause: { startMinute: dailyPause.startMinute, endMinute: dailyPause.endMinute } } : {};
  if (kind === "hourglass") return { kind, baseMs, ...pause };
  const delayMs = parseMsField(b.delayMs ?? 0, "delayMs", 0, MAX_TIME_MS);
  const incrementMs = parseMsField(b.incrementMs ?? 0, "incrementMs", 0, MAX_TIME_MS);
  return { kind, baseMs, delayMs, incrementMs, ...pause };
}

// ---------- Helpers de parse ----------

function parsePosition(raw: unknown): Position {
  if (
    typeof raw !== "string" ||
    raw.trim() === "" ||
    !/^-?\d+(,\s*-?\d+)*$/.test(raw.trim())
  ) {
    throw new Error("posicao invalida (ex.: 3,3 ou 1,2,0)");
  }
  const pos = raw.trim().split(",").map(Number) as number[];
  if (pos.length < 2 || pos.length > 4) {
    throw new Error("posicao deve ter entre 2 e 4 coordenadas");
  }
  return pos;
}

function parsePlayer(raw: unknown): number {
  if (
    typeof raw !== "number" ||
    !Number.isInteger(raw) ||
    raw < 0 ||
    raw >= MAX_PLAYERS
  ) {
    throw new Error("player deve ser inteiro entre 0 e 23");
  }
  return raw;
}

/**
 * `player` de uma peça, com a regra da parede: `wall` exige `player = -1`
 * (ausente também vale — a parede não tem dono); os demais kinds seguem
 * `parsePlayer` (0..23).
 */
function parsePiecePlayer(raw: unknown, kind: PieceKind): number {
  if (kind === "wall") {
    if (raw !== undefined && raw !== null && raw !== NO_PLAYER) {
      throw new Error(`parede nao tem jogador (use player = ${NO_PLAYER})`);
    }
    return NO_PLAYER;
  }
  return parsePlayer(raw);
}

function parsePromotionArray(
  raw: unknown,
  numPlayers: number,
  d: number,
  sizes: readonly number[]
): (PromotionPlane | null)[] {
  if (raw === undefined) return Array(numPlayers).fill(null);
  if (!Array.isArray(raw) || raw.length !== numPlayers) {
    throw new Error(`promotions deve ter ${numPlayers} elementos`);
  }
  return raw.map((r) => parsePromotion(r, d, sizes));
}

/** Opções de promoção de UM slot: array não vazio de kinds promovíveis. */
function parsePromotionOptions(raw: unknown): PieceKind[] {
  if (!Array.isArray(raw) || raw.length === 0) {
    throw new Error("options deve ser um array não vazio de peças (ex.: [\"queen\"])");
  }
  const out: PieceKind[] = [];
  for (const v of raw) {
    if (
      typeof v !== "string" ||
      !(PROMOTION_KINDS as readonly string[]).includes(v)
    ) {
      throw new Error(
        `peça inválida nas opções de promoção: ${String(v)} (válidas: ${PROMOTION_KINDS.join(", ")})`
      );
    }
    if (!out.includes(v as PieceKind)) out.push(v as PieceKind);
  }
  return out;
}

/** Opções por jogador na criação (opcional; ausente = padrão do core). */
function parsePromotionOptionsArray(
  raw: unknown,
  numPlayers: number
): PieceKind[][] | undefined {
  if (raw === undefined || raw === null) return undefined;
  if (!Array.isArray(raw) || raw.length !== numPlayers) {
    throw new Error(`promotionOptions deve ter ${numPlayers} elementos`);
  }
  return raw.map((r) => parsePromotionOptions(r));
}

function parseTurnOrder(raw: unknown, numPlayers: number): number[] | null {
  if (raw === undefined || raw === null) return null;
  if (!Array.isArray(raw) || raw.length !== numPlayers) {
    throw new Error(`turnOrder deve ter ${numPlayers} elementos`);
  }
  const seen = new Set<number>();
  for (const v of raw) {
    if (typeof v !== "number" || !Number.isInteger(v) || seen.has(v)) {
      throw new Error("turnOrder deve ser uma permutação de 0..N-1");
    }
    seen.add(v);
  }
  return raw as number[];
}

function parseKind(raw: unknown): PieceKind {
  if (
    typeof raw === "string" &&
    (PIECE_KINDS as readonly string[]).includes(raw)
  ) {
    return raw as PieceKind;
  }
  throw new Error("peca invalida (ex.: queen)");
}

function parsePlayerColor(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  if (typeof value !== "string" || !/^#[0-9a-fA-F]{3,8}$/.test(value)) {
    throw new Error("cor invalida (use #rrggbb)");
  }
  return value;
}

function parsePlayerColors(raw: unknown, numPlayers: number): (string | null)[] {
  if (raw === undefined || raw === null) {
    return Array.from({ length: numPlayers }, () => null);
  }
  if (!Array.isArray(raw)) {
    throw new Error("playerColors deve ser um array (ou ausente)");
  }
  const out = raw.map(parsePlayerColor).slice(0, numPlayers);
  while (out.length < numPlayers) out.push(null);
  return out;
}

const app = express();
app.use(cors());
app.use("/api", androidApkRouter());
const jsonBody = express.json();
const boardJsonBody = express.json({ limit: "512kb" });
app.use((req, res, next) => {
  const parse = req.method === "POST" && /^\/api\/(games|templates)\/?$/i.test(req.path)
    ? boardJsonBody : jsonBody;
  parse(req, res, next);
});

// As partidas geradas conservam as regras e as vagas da tabela.
app.use("/api/games/:id", (req, res, next) => {
  const g = games.get(req.params.id);
  if (!g || req.method === "GET" || req.method === "HEAD") return next();
  if (g.championshipId && championships.get(g.championshipId)?.cancelledAt) {
    return res.status(409).json({ error: "Campeonato cancelado." });
  }
  if (g.fixture && (req.path === "/" ? req.method === "DELETE" :
      /^\/(register|unregister|guest|invites|place|promotion|promotions|promotionOptions|classic-promotions|teams|rules|timeControl|reorder|shuffle|reserve-bot)(?:\/|$)/.test(req.path))) {
    return res.status(409).json({ error: "As regras e vagas desta partida foram definidas pelo modelo do campeonato." });
  }
  if (g.championshipModel && /^\/(register|guest|invites|start|schedule)(?:\/|$)/.test(req.path)) {
    return res.status(409).json({ error: "As vagas serão preenchidas nas partidas geradas a partir do modelo." });
  }
  next();
});

app.get("/api/health", (_req: Request, res: Response) => {
  res.json({ ok: true, games: games.size, users: users.size, templates: templates.size });
});

// ---------- Autenticação ----------

// Cria um usuário com senha. Nome único (compara sem distinguir maiúscula/minúscula).
app.post("/api/users", (req: Request, res: Response) => {
  const body = req.body ?? {};
  const name = typeof body.name === "string" ? body.name.trim() : "";
  const password = typeof body.password === "string" ? body.password : "";

  if (!name || name.length > 50) {
    return res.status(400).json({ error: "nome deve ter entre 1 e 50 caracteres" });
  }
  if (password.length < 6) {
    return res.status(400).json({ error: "senha deve ter pelo menos 6 caracteres" });
  }

  const lower = name.toLowerCase();
  if (lower === ADMIN_NAME) {
    return res
      .status(409)
      .json({ error: `nome "${ADMIN_NAME}" é reservado` });
  }
  if ([...users.values()].some((u) => u.name.toLowerCase() === lower)) {
    return res.status(409).json({ error: `nome "${name}" ja existe` });
  }

  const { passwordHash, salt } = hashPassword(password);
  const u: UserRecord = {
    id: crypto.randomUUID(),
    sessionToken: crypto.randomBytes(32).toString("hex"),
    name,
    passwordHash,
    salt,
    createdAt: new Date().toISOString(),
    passwordChanged: true,
  };
  saveUserRecord(u);
  res.status(201).json({ ...publicUser(u), token: u.sessionToken });
});

// Login: retorna o usuário e o token de sessão se nome e senha forem válidos.
app.post("/api/auth/login", (req: Request, res: Response) => {
  const body = req.body ?? {};
  const name = typeof body.name === "string" ? body.name.trim() : "";
  const password = typeof body.password === "string" ? body.password : "";

  if (!name) {
    return res.status(400).json({ error: "nome e senha sao obrigatorios" });
  }
  const lower = name.toLowerCase();
  const u = [...users.values()].find((x) => x.name.toLowerCase() === lower);
  if (!u || !verifyPassword(password, u)) {
    return res.status(401).json({ error: "nome ou senha invalido" });
  }
  if (!u.sessionToken) {
    const updated = { ...u, sessionToken: crypto.randomBytes(32).toString("hex") };
    saveUserRecord(updated);
    return res.json({ ...publicUser(updated), token: updated.sessionToken });
  }
  res.json({ ...publicUser(u), token: u.sessionToken });
});

app.get("/api/users/me", (req: Request, res: Response) => {
  const u = findUserFromReq(req);
  if (!u) return res.status(401).json({ error: "usuario nao autenticado" });
  res.json(publicUser(u));
});

// Altera nome e/ou senha do usuário logado. Body: { name? , password? }.
// name: único (vs outros usuários), 1..50. password: >= 6 (se presente).
app.patch("/api/users/me", (req: Request, res: Response) => {
  const u = findUserFromReq(req);
  if (!u) return res.status(401).json({ error: "usuario nao autenticado" });
  const body = req.body ?? {};
  const name =
    typeof body.name === "string" ? body.name.trim() : "";
  const password =
    typeof body.password === "string" ? body.password.trim() : "";
  const hasName = name.length > 0;
  const hasPassword = password.length >= 6;
  if (!hasName && !hasPassword) {
    return res
      .status(400)
      .json({ error: "informe nome novo ou senha nova" });
  }
  if (hasName) {
    if (name.length > 50) {
      return res.status(400).json({ error: "nome até 50 caracteres" });
    }
    const lower = name.toLowerCase();
    if (isRootAdmin(u) && lower !== ADMIN_NAME) {
      return res.status(400).json({ error: "o nome da conta admin é reservado" });
    }
    if ([
      ...users.values(),
    ].some((x) => x.id !== u.id && x.name.toLowerCase() === lower)) {
      return res
        .status(409)
        .json({ error: `nome "${name}" ja existe` });
    }
    u.name = name;
  }
  if (hasPassword) {
    const { passwordHash, salt } = hashPassword(password);
    u.passwordHash = passwordHash;
    u.salt = salt;
    u.passwordChanged = true;
  }
  persist();
  // O nome/senha do usuário não mexe em nenhum jogo — só os nomes exibidos
  // (listagem/abas) mudam. Avisa os clientes a recarregarem a lista.
  notify({ type: "games" });
  if (hasName) notify({ type: "accounts" });
  res.json(publicUser(u));
});

app.patch("/api/users/:id/password", (req: Request, res: Response) => {
  const admin = findUserFromReq(req);
  if (!admin) return res.status(401).json({ error: "usuário não autenticado" });
  if (!isAdmin(admin)) return res.status(403).json({ error: "apenas o admin pode redefinir senhas" });
  const target = users.get(req.params.id);
  if (!target) return res.status(404).json({ error: "conta não encontrada" });
  if (target.id === admin.id) return res.status(400).json({ error: "use Editar conta para trocar sua senha" });
  if (isRootAdmin(target)) return res.status(403).json({ error: "a senha do administrador principal só pode ser alterada pela própria conta" });
  const password = req.body?.password;
  if (typeof password !== "string" || password.length < 6) {
    return res.status(400).json({ error: "senha deve ter pelo menos 6 caracteres" });
  }
  const updated = { ...target, ...hashPassword(password), sessionToken: undefined };
  saveUserRecord(updated);
  notify({ type: "accounts" });
  res.sendStatus(204);
});

const adminRouter = express.Router();
adminRouter.use((req, res, next) => {
  const user = findUserFromReq(req);
  if (!user) return res.status(401).json({ error: "usuário não autenticado" });
  if (!isAdmin(user)) return res.status(403).json({ error: "acesso restrito a administradores" });
  next();
});

adminRouter.get("/users", (_req, res) => {
  res.json([...users.values()]
    .map((user) => ({ id: user.id, name: user.name, isAdmin: isAdmin(user), isRootAdmin: isRootAdmin(user) }))
    .sort((a, b) => a.name.localeCompare(b.name, "pt-BR")));
});

adminRouter.patch("/users/:id", (req, res) => {
  const target = users.get(req.params.id);
  if (!target) return res.status(404).json({ error: "conta não encontrada" });
  const admin = req.body?.isAdmin;
  if (typeof admin !== "boolean") return res.status(400).json({ error: "informe se a conta deve ser administradora" });
  if (isRootAdmin(target)) return res.status(409).json({ error: "a função do administrador principal é permanente" });
  if (isAdmin(target) !== admin) {
    saveUserRecord({ ...target, admin });
    notify({ type: "accounts" });
  }
  res.sendStatus(204);
});

adminRouter.post("/users/merge", (req, res) => {
  const { fromId, toId } = req.body ?? {};
  if (typeof fromId !== "string" || typeof toId !== "string" || fromId === toId) {
    return res.status(400).json({ error: "Selecione duas contas diferentes." });
  }
  const source = users.get(fromId);
  const target = users.get(toId);
  if (!source || !target) return res.status(404).json({ error: "Uma das contas não foi encontrada." });
  if (isRootAdmin(source)) return res.status(409).json({ error: "A conta do administrador principal é permanente." });
  applyAccountTransfer(source, target, true, true);
  res.sendStatus(204);
});

adminRouter.get("/game-retention", (_req, res) => {
  res.json(getGameRetention());
});

adminRouter.patch("/game-retention", (req, res) => {
  const { unstartedHours, finishedHours } = req.body ?? {};
  if (!isRetentionHours(unstartedHours) || !isRetentionHours(finishedHours)) {
    return res.status(400).json({ error: "informe prazos inteiros de 1 a 87600 horas, ou null para desativar" });
  }
  const retention = { unstartedHours, finishedHours };
  const expired = expiredGames(retention);
  removeGames(expired, retention);
  res.json({ ...retention, deleted: expired.size });
});

app.use("/api/admin", adminRouter);

function publicTransfer(offer: TransferOffer) {
  const from = users.get(offer.fromId)!;
  return {
    ...offer,
    fromName: from.name,
    toName: playerName(offer.toId),
    deletesSource: !isAdmin(from),
  };
}

function saveTransfers(next: Map<string, TransferOffer>): void {
  saveState([...users.values()], [...games.values()], [...templates.values()], [...next.values()]);
  transfers = next;
  notify({ type: "accounts" });
}

app.get("/api/transfers", (req: Request, res: Response) => {
  const u = findUserFromReq(req);
  if (!u) return res.status(401).json({ error: "usuário não autenticado" });
  res.json([...transfers.values()]
    .filter((offer) => offer.fromId === u.id || offer.toId === u.id)
    .map(publicTransfer));
});

app.post("/api/transfers", (req: Request, res: Response) => {
  const u = findUserFromReq(req);
  if (!u) return res.status(401).json({ error: "usuário não autenticado" });
  const { toId, includeTemplates = false } = req.body ?? {};
  if (typeof toId !== "string" || toId === u.id || typeof includeTemplates !== "boolean") {
    return res.status(400).json({ error: "selecione outra conta para receber a transferência" });
  }
  if (!users.has(toId)) return res.status(404).json({ error: "conta não encontrada" });
  if ([...transfers.values()].some((offer) => offer.fromId === u.id)) {
    return res.status(409).json({ error: "já existe uma oferta enviada por esta conta" });
  }
  const offer = { id: crypto.randomUUID(), fromId: u.id, toId, includeTemplates };
  const next = new Map(transfers);
  next.set(offer.id, offer);
  saveTransfers(next);
  res.status(201).json(publicTransfer(offer));
});

app.delete("/api/transfers/:id", (req: Request, res: Response) => {
  const u = findUserFromReq(req);
  if (!u) return res.status(401).json({ error: "usuário não autenticado" });
  const offer = transfers.get(req.params.id);
  if (!offer || (offer.fromId !== u.id && offer.toId !== u.id)) {
    return res.status(404).json({ error: "oferta não encontrada" });
  }
  const next = new Map(transfers);
  next.delete(offer.id);
  saveTransfers(next);
  res.sendStatus(204);
});

app.post("/api/transfers/:id/accept", (req: Request, res: Response) => {
  const target = findUserFromReq(req);
  if (!target) return res.status(401).json({ error: "usuário não autenticado" });
  const offer = transfers.get(req.params.id);
  if (!offer || offer.toId !== target.id) {
    return res.status(404).json({ error: "oferta não encontrada para esta conta" });
  }
  const source = users.get(offer.fromId)!;
  applyAccountTransfer(source, target, offer.includeTemplates, false, offer.id);
  res.sendStatus(204);
});

function applyAccountTransfer(
  source: UserRecord,
  target: UserRecord,
  includeTemplates: boolean,
  administrative: boolean,
  offerId?: string,
): void {
  const deleteSource = administrative || !isAdmin(source);
  const updatedGames = new Map<string, GameRecord>();
  const updatedTemplates = new Map<string, TemplateRecord>();
  const updatedAt = new Date().toISOString();

  for (const game of games.values()) {
    const updated = transferGame(game, source, target, deleteSource, administrative, updatedAt);
    if (updated !== game) updatedGames.set(game.id, updated);
  }

  for (const t of templates.values()) {
    if (t.creatorId !== source.id) continue;
    if (includeTemplates) updatedTemplates.set(t.id, { ...t, creatorId: target.id, formerCreatorName: undefined });
    else if (deleteSource) updatedTemplates.set(t.id, { ...t, formerCreatorName: source.name });
  }

  const nextTransfers = new Map(transfers);
  for (const pending of transfers.values()) {
    if (pending.id === offerId || (deleteSource && pending.fromId === source.id)) {
      nextTransfers.delete(pending.id);
    } else if (deleteSource && pending.toId === source.id) {
      if (administrative && pending.fromId !== target.id) {
        nextTransfers.set(pending.id, { ...pending, toId: target.id });
      } else nextTransfers.delete(pending.id);
    }
  }
  const nextChampionships = [...championships.values()].map(championship =>
    transferChampionship(championship, source.id, target.id));
  const championshipsChanged = nextChampionships.some(c => c !== championships.get(c.id));
  saveState(
    [...users.values()].filter((u) => !deleteSource || u.id !== source.id),
    [...games.values()].map((g) => updatedGames.get(g.id) ?? g),
    [...templates.values()].map((t) => updatedTemplates.get(t.id) ?? t),
    [...nextTransfers.values()],
    undefined,
    nextChampionships,
  );
  for (const championship of nextChampionships) championships.set(championship.id, championship);
  if (deleteSource) users.delete(source.id);
  transfers = nextTransfers;
  for (const g of updatedGames.values()) games.set(g.id, g);
  for (const t of updatedTemplates.values()) templates.set(t.id, t);
  if (updatedGames.size > 0 || championshipsChanged) notify({ type: "games", refreshOpenGame: true });
  if (updatedGames.size > 0) {
    notify({ type: "invitations" });
    if (deleteSource) for (const id of updatedGames.keys()) notify({ type: "chat", id });
  }
  if (updatedTemplates.size > 0) notify({ type: "templates" });
  notify({ type: "accounts" });
}

// ---------- Jogos ----------

// Estado compacto das vagas manuais para notificações móveis.
app.get("/api/companion/turns", (req: Request, res: Response) => {
  const u = findUserFromReq(req);
  if (!u) return res.status(401).json({ error: "usuario nao autenticado" });
  const now = Date.now();
  const watched = [];
  for (const g of games.values()) {
    const slots = g.players.filter((p) => p.userId === u.id && !p.botLevel && !p.reserveTakenOver).map((p) => p.id);
    if (!slots.length || g.status === "finished") continue;
    watched.push({
      id: g.id, name: g.name, status: g.status, slots,
      player: g.board.currentPlayer, ply: g.history.length, time: g.time, serverNow: now,
    });
  }
  res.json(watched);
});

function canManageChampionship(u: UserRecord, id: string): boolean {
  return championships.get(id)?.creatorId === u.id || isAdmin(u);
}

function isChampionshipScoring(value: unknown): value is ChampionshipScoring {
  return value === "gamePoints" || value === "result";
}

function parseSchedule(raw: unknown): string {
  if (typeof raw !== "string" || !Number.isFinite(Date.parse(raw)) || Date.parse(raw) <= Date.now()) {
    throw new Error("Escolha uma data e um horário futuros para iniciar a partida.");
  }
  return new Date(raw).toISOString();
}

function championshipStatus(matches: GameRecord[], queued = 0): GameStatus {
  if (matches.every(g => g.status === "pre")) return "pre";
  if (queued || matches.some(g => g.status !== "finished")) return "active";
  const latest = latestBracketMatches(matches);
  return [...latest.values()].every(g => g.cancelledAt || advancingPlayer(g)) ? "finished" : "active";
}

function latestBracketMatches(matches: GameRecord[]): Map<string, GameRecord> {
  const latest = new Map<string, GameRecord>();
  for (const g of matches) {
    if (!g.fixture?.round) continue;
    const root = g.fixture.replayOf ?? g.id;
    if (!latest.has(root) || g.fixture.replayOf) latest.set(root, g);
  }
  return latest;
}

app.get("/api/championships", (_req: Request, res: Response) => {
  const matchesByChampionship = new Map<string, GameRecord[]>();
  for (const match of games.values()) {
    if (!match.championshipId) continue;
    const matches = matchesByChampionship.get(match.championshipId) ?? [];
    matches.push(match);
    matchesByChampionship.set(match.championshipId, matches);
  }
  res.json([...championships.values()].map(championship => {
    const entries = matchesByChampionship.get(championship.id) ?? [];
    const model = entries.find(match => match.championshipModel);
    const matches = entries.filter(match => !match.championshipModel);
    const queuedMatches = championship.fixtureBatches?.reduce((total, batch) => total + batch.pending.length, 0) ?? 0;
    const status = championshipStatus(matches, queuedMatches);
    const { fixtureBatches: _fixtureBatches, ...publicChampionship } = championship;
    matches.sort((a, b) => (a.fixture?.round ?? 0) - (b.fixture?.round ?? 0) ||
      (a.scheduledAt ?? "").localeCompare(b.scheduledAt ?? ""));
    return {
      ...publicChampionship,
      status,
      queuedMatches,
      stockfishAvailable: status === "pre" && championshipSupportsStockfish(championship, entries),
      defaultNoShowMs: defaultNoShowMs(model?.time.control ?? { kind: "none" }),
      model: model ? { id: model.id, name: model.name, seats: model.board.numPlayers, blocker: modelBlocker(model) } : null,
      matches: matches.map(match => ({
        id: match.id,
        name: match.name,
        status: match.status,
        cancelledAt: match.cancelledAt,
        cancelReason: match.cancelReason,
        scheduledAt: match.scheduledAt,
        scheduleBlocker: match.status === "pre" ? startBlocker(match) : null,
        scoring: match.rules.victory === "score",
        round: match.fixture?.round,
        replay: !!match.fixture?.replayOf,
        reserveVacancies: match.players.filter(p => canCallReserve(match, p.id) &&
          !championshipWithoutPlayers(match, p.id)).map(p => p.id),
        cancelReserveSlot: match.players.find(p => canCallReserve(match, p.id) &&
          championshipWithoutPlayers(match, p.id))?.id,
        players: match.players.map(p => {
          if (p.reserveTakenOver) return p.userId ? `${playerNameOrEmpty(p)} (bot reserva)` : "Bot reserva";
          if (slotOccupied(p)) return playerNameOrEmpty(p);
          const invitation = match.invitations.find(inv => inv.slot === p.id);
          if (invitation) return playerName(invitation.userId);
          const source = match.fixture?.sources[p.id];
          if (source && typeof source !== "string") {
            const previous = games.get(source.winnerOf);
            return previous ? "Vencedor de " + previous.name : null;
          }
          return null;
        }),
        winner: matchWinnerName(match),
        advances: match.fixture?.round ? advancingPlayer(match)?.name : undefined,
      })),
      standings: championshipStandings(matches, championship.scoring, playerName),
    };
  }));
});

app.post("/api/championships", (req: Request, res: Response) => {
  const u = findUserFromReq(req);
  if (!u) return res.status(401).json({ error: "Entre na sua conta." });
  const name = typeof req.body?.name === "string" ? req.body.name.trim() : "";
  if (!name || name.length > 80) return res.status(400).json({ error: "Informe um nome de até 80 caracteres." });
  const scoring: unknown = req.body?.scoring ?? "gamePoints";
  if (!isChampionshipScoring(scoring)) return res.status(400).json({ error: "Opção de pontuação inválida." });
  const championship = { id: crypto.randomUUID(), name, creatorId: u.id, scoring, reserveBot: null };
  championships.set(championship.id, championship);
  try {
    persist();
  } catch (err) {
    championships.delete(championship.id);
    throw err;
  }
  notify({ type: "games" });
  res.status(201).json(championship);
});

app.patch("/api/championships/:id", (req: Request, res: Response) => {
  const championship = championships.get(req.params.id);
  if (!championship) return res.status(404).json({ error: "Campeonato não encontrado." });
  const u = findUserFromReq(req);
  if (!u) return res.status(401).json({ error: "Entre na sua conta." });
  if (!canManageChampionship(u, championship.id)) {
    return res.status(403).json({ error: "Apenas a organização pode alterar a pontuação." });
  }
  if (championship.cancelledAt) return res.status(409).json({ error: "Campeonato cancelado." });
  if ([...games.values()].some(match => match.championshipId === championship.id && match.status !== "pre")) {
    return res.status(409).json({ error: "A pontuação fica fixa após a primeira partida começar." });
  }
  const scoring: unknown = req.body?.scoring;
  if (!isChampionshipScoring(scoring)) return res.status(400).json({ error: "Opção de pontuação inválida." });
  const updated = { ...championship, scoring };
  championships.set(championship.id, updated);
  try {
    persist();
  } catch (err) {
    championships.set(championship.id, championship);
    throw err;
  }
  notify({ type: "games" });
  const { fixtureBatches: _fixtureBatches, ...publicChampionship } = updated;
  res.json(publicChampionship);
});

app.delete("/api/championships/:id", (req: Request, res: Response) => {
  const championship = championships.get(req.params.id);
  if (!championship) return res.status(404).json({ error: "Campeonato não encontrado." });
  const u = findUserFromReq(req);
  if (!u) return res.status(401).json({ error: "Entre na sua conta." });
  if (!canManageChampionship(u, championship.id)) {
    return res.status(403).json({ error: "Apenas a organização ou a administração pode excluir." });
  }
  const matches = [...games.values()].filter(g => g.championshipId === championship.id);
  if (!isAdmin(u) && championshipStatus(matches.filter(g => !g.championshipModel), championship.fixtureBatches?.some(b => b.pending.length) ? 1 : 0) === "active") {
    return res.status(409).json({ error: "Apenas a administração pode excluir um campeonato em andamento." });
  }
  saveState([...users.values()],
    [...games.values()].filter(g => g.championshipId !== championship.id),
    [...templates.values()], [...transfers.values()], undefined,
    [...championships.values()].filter(c => c.id !== championship.id));
  championships.delete(championship.id);
  for (const match of matches) {
    games.delete(match.id);
    notify({ type: "game", id: match.id });
  }
  notify({ type: "games" });
  notify({ type: "invitations" });
  res.sendStatus(204);
});

app.post("/api/championships/:id/cancel", (req: Request, res: Response) => {
  const championship = championships.get(req.params.id);
  if (!championship) return res.status(404).json({ error: "Campeonato não encontrado." });
  const u = findUserFromReq(req);
  if (!u) return res.status(401).json({ error: "Entre na sua conta." });
  if (!canManageChampionship(u, championship.id)) return res.status(403).json({ error: "Apenas a organização pode cancelar." });
  if (championship.cancelledAt) return res.sendStatus(204);
  const matches = [...games.values()].filter(g => g.championshipId === championship.id);
  if (matches.some(g => g.status !== "pre")) {
    return res.status(409).json({ error: "O campeonato já começou." });
  }
  const previousInvitations = matches.map(g => g.invitations);
  championship.cancelledAt = new Date().toISOString();
  try {
    for (const match of matches) pruneInvitations(match);
    persist();
  } catch (err) {
    delete championship.cancelledAt;
    for (const [i, match] of matches.entries()) match.invitations = previousInvitations[i];
    throw err;
  }
  notify({ type: "games", refreshOpenGame: true });
  notify({ type: "invitations" });
  res.sendStatus(204);
});

const SCHEDULE_CONFLICT = "Já existe partida do campeonato nesse horário para um dos jogadores.";

function tournamentSlots(championshipId: string, except?: string, added: GameRecord[] = []) {
  return scheduledChampionshipSlots([...games.values(), ...added].filter(g =>
    g.id !== except && g.championshipId === championshipId && !g.championshipModel));
}

function conflictingInvitation(game: GameRecord, userId: string): boolean {
  if (!game.championshipId || !game.scheduledAt) return false;
  for (const other of games.values()) {
    if (other.id !== game.id && other.championshipId === game.championshipId &&
        (game.fixture?.onAvailability || other.fixture?.onAvailability) && playingAccounts(other).has(userId)) {
      return true;
    }
  }
  const occupied = tournamentSlots(game.championshipId, game.id).get(Date.parse(game.scheduledAt));
  return occupied?.has(userId) === true;
}

function fixtureSetup(game: GameRecord): FixtureSetup {
  return {
    board: game.fixture?.initialBoard ?? game.board.snapshot(),
    control: game.time.control,
    rules: game.rules,
    playerColors: [...game.playerColors],
    playerOutlineColors: [...game.playerOutlineColors],
  };
}

function createFixture(
  championship: Championship, setup: FixtureSetup, fixture: ChampionshipFixture,
  id: string, name: string, scheduledAt: string,
): GameRecord {
  const now = new Date().toISOString();
  const board = Board.fromSnapshot(setup.board);
  return {
    id, name, board, scheduledAt, fixture,
    status: "pre",
    time: newTimeState(setup.control, board.numPlayers),
    creatorId: championship.creatorId,
    championshipId: championship.id,
    reserveBot: championship.reserveBot ?? null,
    players: Array.from({ length: board.numPlayers }, (_, id) => ({ id, userId: null, guestName: null })),
    playerColors: [...setup.playerColors],
    playerOutlineColors: [...setup.playerOutlineColors],
    rules: setup.rules,
    result: null,
    drawProposal: null,
    scores: Array(board.numPlayers).fill(0),
    eliminated: [],
    scoreLog: [],
    lastMover: null,
    history: [],
    chat: [],
    chatBans: [],
    invitations: [],
    createdAt: now,
    startedAt: null,
    finishedAt: null,
    lastUpdatedAt: now,
  };
}

function inviteFixture(g: GameRecord, lineup: (string | null)[]): void {
  const invitedAt = new Date().toISOString();
  const invited = new Set<string>();
  for (const [slot, userId] of lineup.entries()) {
    if (!userId) continue;
    const guestName = invited.has(userId) ? playerName(userId) : undefined;
    invited.add(userId);
    if (userId === g.creatorId) {
      g.players[slot].userId = userId;
      g.players[slot].guestName = guestName ?? null;
      if (guestName) g.players[slot].mergedAccount = true;
    } else g.invitations.push({ id: crypto.randomUUID(), userId, slot, invitedAt, guestName });
  }
}

function advancingPlayer(g: GameRecord): { id: string; name: string } | null {
  if (!g.result) return null;
  const winner = "winner" in g.result ? g.result.winner : null;
  const eligible = g.players.filter(p => p.userId && !p.reserveTakenOver && !g.time.flagged[p.id]);
  const matchWinner = winner === null ? null :
    eligible.find(p => p.id === winner) ?? eligible.find(p => g.board.allied(p.id, winner));
  // Com uma única conta presente, o reserva da vaga vazia joga a partida sem tomar a vaga na próxima rodada.
  const soleOpponent = eligible.length === 1 && g.players.some(p => p.reserveCalled) ? eligible[0] : null;
  const botOnlyWinner = eligible.length === 0 && winner !== null
    ? g.players.find(p => p.id === winner && p.reserveCalled && p.userId)
    : null;
  const player = matchWinner ?? soleOpponent ?? botOnlyWinner;
  return player?.userId ? { id: player.userId, name: playerNameOrEmpty(player) } : null;
}

function playingAccounts(game: GameRecord): Set<string> {
  if (game.status === "pre") return scheduledPlayers(game);
  const accounts = new Set<string>();
  if (game.status === "active") {
    for (const p of game.players) if (p.userId && !p.reserveTakenOver && !game.time.flagged[p.id] &&
        !game.eliminated.includes(p.id)) accounts.add(p.userId);
  }
  return accounts;
}

function reservedAccounts(championshipId: string, added: readonly GameRecord[] = []): Set<string> {
  const busy = new Set<string>();
  for (const game of [...games.values(), ...added]) {
    if (game.championshipId !== championshipId || game.championshipModel) continue;
    for (const account of playingAccounts(game)) busy.add(account);
  }
  return busy;
}

function fixtureLineup(sources: readonly FixtureSource[], latest: Map<string, GameRecord>): string[] | null {
  const lineup: string[] = [];
  for (const source of sources) {
    const prior = typeof source === "string" ? undefined : latest.get(source.winnerOf);
    const account = typeof source === "string" ? source : prior && advancingPlayer(prior)?.id;
    if (!account || !users.has(account)) return null;
    lineup.push(account);
  }
  return lineup;
}

/** Só cria as partidas que podem reservar todas as contas agora. */
function stageFixtureQueue(championship: Championship, now: number): GameRecord[] {
  const batches = championship.fixtureBatches ?? [];
  if (!batches.length || championship.cancelledAt) return [];
  const ownGames = [...games.values()].filter(g => g.championshipId === championship.id);
  const latest = latestBracketMatches(ownGames);
  const busy = reservedAccounts(championship.id);
  const created: GameRecord[] = [];
  const remaining: ChampionshipBatch[] = [];
  for (const batch of batches) {
    const pending: QueuedFixture[] = [];
    for (const item of batch.pending) {
      const lineup = fixtureLineup(item.sources, latest);
      if (!lineup || lineup.some(account => busy.has(account))) {
        pending.push(item);
        continue;
      }
      const fixture: ChampionshipFixture = {
        sources: item.sources, round: item.round, onAvailability: true,
        permutationRevision: batch.permutationRevision,
        initialBoard: item.round ? batch.setup.board : undefined,
      };
      const startAt = new Date(Math.max(now, Date.parse(batch.earliest))).toISOString();
      const game = createFixture(championship, batch.setup, fixture, item.id, item.name, startAt);
      inviteFixture(game, lineup);
      for (const account of lineup) busy.add(account);
      created.push(game);
    }
    if (pending.length) remaining.push({ ...batch, pending });
  }
  if (created.length) championship.fixtureBatches = remaining;
  return created;
}

function saveQueuedFixtures(championship: Championship, now: number, batch?: ChampionshipBatch): number {
  const previous = championship.fixtureBatches;
  if (batch) championship.fixtureBatches = [...(previous ?? []), batch];
  let created: GameRecord[] = [];
  try {
    created = stageFixtureQueue(championship, now);
    if (!created.length && !batch) return 0;
    for (const game of created) games.set(game.id, game);
    persist();
  } catch (err) {
    championship.fixtureBatches = previous;
    for (const game of created) games.delete(game.id);
    throw err;
  }
  notify({ type: "games" });
  if (created.length) notify({ type: "invitations" });
  return created.length;
}

function updateFixtureQueues(now: number): void {
  for (const championship of championships.values()) {
    if (!championship.fixtureBatches?.length || championship.cancelledAt) continue;
    try {
      saveQueuedFixtures(championship, now);
    } catch (err) {
      console.error("Falha ao criar partidas para jogadores disponíveis:", err);
    }
  }
}

function updateElimination(now: number): void {
  const bracket = [...games.values()].filter(g => g.fixture?.round && g.championshipId &&
    !championships.get(g.championshipId)?.cancelledAt);
  if (!bracket.length) return;
  const latest = latestBracketMatches(bracket);
  const added: GameRecord[] = [];
  const changed: { match: GameRecord; scheduledAt: string | undefined }[] = [];
  for (const [root, match] of latest) {
    const fixture = match.fixture!;
    if (match.cancelledAt) continue;
    if (match.status === "finished") {
      if (!advancingPlayer(match)) {
        const lineup = match.players.map(p => p.reserveCalled ? null : p.userId);
        if (!match.players.some(p => p.userId) ||
            match.players.some((p, slot) => !p.reserveCalled && !lineup[slot])) continue;
        const accounts = lineup.filter((id): id is string => id !== null);
        const championship = championships.get(match.championshipId!);
        if (!championship) continue;
        const delay = fixture.replayDelayMs ?? 60_000;
        let at = now;
        if (fixture.onAvailability) {
          const busy = reservedAccounts(championship.id, added);
          if (accounts.some(id => busy.has(id))) continue;
        } else {
          const slots = tournamentSlots(championship.id, undefined, added);
          at = reserveMatchTime(slots, accounts, now + delay, delay)!;
        }
        const first = games.get(root)!;
        const replay = createFixture(championship, fixtureSetup(match), { ...fixture, replayOf: root },
          crypto.randomUUID(), first.name + " · desempate", new Date(at).toISOString());
        for (const p of match.players.filter(p => p.reserveCalled)) {
          replay.players[p.id] = { ...p };
          installVacancyReserve(replay, p.id, now);
        }
        inviteFixture(replay, lineup);
        added.push(replay);
      }
      continue;
    }
    if (match.status !== "pre" || match.invitations.length || match.players.some(slotOccupied)) continue;
    if (fixture.sources.some(source => typeof source !== "string" && latest.get(source.winnerOf)?.cancelledAt)) {
      cancelChampionshipMatch(match, now);
      continue;
    }
    const lineup = fixtureLineup(fixture.sources, latest);
    if (!lineup) continue;
    const slots = tournamentSlots(match.championshipId!, match.id, added);
    const planned = Date.parse(match.scheduledAt ?? "") || now;
    const delay = fixture.replayDelayMs ?? 60_000;
    const at = reserveMatchTime(slots, lineup, planned, 0) ??
      reserveMatchTime(slots, lineup, Math.max(now, planned) + delay, delay)!;
    changed.push({ match, scheduledAt: match.scheduledAt });
    match.scheduledAt = new Date(at).toISOString();
    inviteFixture(match, lineup);
  }
  if (!added.length && !changed.length) return;
  for (const match of added) games.set(match.id, match);
  try {
    persist();
  } catch (err) {
    for (const match of added) games.delete(match.id);
    for (const { match, scheduledAt } of changed) {
      match.scheduledAt = scheduledAt;
      match.invitations = [];
      for (const slot of match.players) slot.userId = null;
    }
    console.error("Falha ao atualizar a chave do campeonato:", err);
    return;
  }
  notify({ type: "games", refreshOpenGame: true });
  notify({ type: "invitations" });
}

app.post("/api/championships/:id/fixtures", (req: Request, res: Response) => {
  const championship = championships.get(req.params.id);
  if (!championship) return res.status(404).json({ error: "Campeonato não encontrado." });
  const u = findUserFromReq(req);
  if (!u) return res.status(401).json({ error: "Entre na sua conta." });
  if (!canManageChampionship(u, championship.id)) return res.status(403).json({ error: "Apenas a organização pode montar as partidas." });
  if (championship.cancelledAt) return res.status(409).json({ error: "Campeonato cancelado." });
  const model = [...games.values()].find(g => g.championshipId === championship.id && g.championshipModel);
  if (!model) return res.status(409).json({ error: "Configure uma partida modelo primeiro." });
  const blocker = modelBlocker(model);
  if (blocker) return res.status(400).json({ error: blocker });
  const { playerIds, mode, scheduledAt } = req.body ?? {};
  if (!Array.isArray(playerIds) || new Set(playerIds).size !== playerIds.length ||
      playerIds.some(id => typeof id !== "string" || !users.has(id))) {
    return res.status(400).json({ error: "Escolha contas existentes, sem repetir jogadores." });
  }
  const seats = model.board.numPlayers;
  if (playerIds.length < seats || (mode === "single" && playerIds.length !== seats)) {
    return res.status(400).json({ error: `Escolha ${mode === "single" ? "exatamente" : "pelo menos"} ${seats} jogadores.` });
  }
  if (mode !== "single" && mode !== "permutations" && mode !== "elimination") {
    return res.status(400).json({ error: "Escolha um formato de campeonato." });
  }
  const existingGames = [...games.values()].filter(g => g.championshipId === championship.id && !g.championshipModel);
  const batches = championship.fixtureBatches ?? [];
  const queued = batches.flatMap(batch => batch.pending);
  if (mode === "elimination" && (existingGames.some(g => g.fixture?.round) || queued.some(f => f.round))) {
    return res.status(409).json({ error: "Este campeonato já tem uma chave de eliminação." });
  }

  const pending: QueuedFixture[] = [];
  try {
    if (playerIds.length > 512) throw new Error("Escolha até 512 contas por lote.");
    const now = Date.now();
    const earliest = scheduledAt === undefined ? new Date(now).toISOString() : parseSchedule(scheduledAt);
    function add(sources: FixtureSource[], round?: number): QueuedFixture {
      const label = round ? ` · rodada ${round}` : "";
      const name = `${championship!.name}${label} · partida ${existingGames.length + queued.length + pending.length + 1}`;
      const item = { id: crypto.randomUUID(), name, sources, round };
      pending.push(item);
      return item;
    }
    if (mode === "elimination") {
      eliminationRounds(playerIds, seats); // valida se o número permite chaves com todas as vagas preenchidas
      let queue: FixtureSource[] = shuffleArray(playerIds);
      for (let round = 1; queue.length >= seats; round++) {
        const next: FixtureSource[] = [];
        const count = Math.floor(queue.length / seats);
        for (let i = 0; i < count; i++) {
          const item = add(queue.slice(i * seats, (i + 1) * seats), round);
          next.push({ winnerOf: item.id });
        }
        queue = shuffleArray([...next, ...queue.slice(count * seats)]);
      }
    } else {
      let lineups = mode === "single" ? [playerIds as string[]] : matchPermutations(playerIds, seats);
      if (mode === "permutations") {
        const existing = new Set([
          ...existingGames.filter(g => g.fixture?.permutationRevision === model.lastUpdatedAt)
            .map(g => JSON.stringify(g.fixture!.sources)),
          ...batches.filter(batch => batch.permutationRevision === model.lastUpdatedAt)
            .flatMap(batch => batch.pending.map(item => JSON.stringify(item.sources))),
        ]);
        lineups = shuffleArray(lineups.filter(lineup => !existing.has(JSON.stringify(lineup))));
        if (!lineups.length) throw new Error("Essas permutações já estão na tabela.");
      }
      for (const lineup of lineups) add(lineup);
    }
    const created = saveQueuedFixtures(championship, now, {
      setup: fixtureSetup(model), earliest, pending,
      permutationRevision: mode === "permutations" ? model.lastUpdatedAt : undefined,
    });
    res.status(201).json({ count: pending.length, created, queued: pending.length - created });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : "Não foi possível montar as partidas." });
  }
});

app.patch("/api/games/:id/schedule", (req: Request, res: Response) => {
  const g = games.get(req.params.id);
  if (!g?.championshipId) return res.status(404).json({ error: "Partida de campeonato não encontrada." });
  const u = findUserFromReq(req);
  if (!u) return res.status(401).json({ error: "Entre na sua conta." });
  if (!isGameAdmin(u, g)) return res.status(403).json({ error: "Apenas a organização pode reagendar a partida." });
  if (g.status !== "pre") return res.status(409).json({ error: "A partida já iniciou." });
  try {
    const scheduledAt = parseSchedule(req.body?.scheduledAt);
    const slots = tournamentSlots(g.championshipId, g.id);
    if (reserveMatchTime(slots, scheduledPlayers(g), Date.parse(scheduledAt), 0) === null) {
      return res.status(409).json({ error: SCHEDULE_CONFLICT });
    }
    g.scheduledAt = scheduledAt;
    touch(g, g.invitations.length > 0);
    res.json({ ...summary(g), board: g.board.snapshot() });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : "Erro ao reagendar a partida." });
  }
});

app.get("/api/games", (_req: Request, res: Response) => {
  // Público: todos (incluindo não autenticados) veem a lista e abrem jogos.
  res.json([...games.values()].map(summary));
});

app.post("/api/games", (req: Request, res: Response) => {
  const u = findUserFromReq(req);
  if (!u) return res.status(401).json({ error: "usuario nao autenticado" });

  const body = req.body ?? {};
  const championshipId = body.championshipId;
  const championshipModel = body.championshipModel === true;
  if (championshipModel && championshipId === undefined) {
    return res.status(400).json({ error: "O modelo precisa pertencer a um campeonato." });
  }
  if (championshipId !== undefined) {
    if (typeof championshipId !== "string" || !championships.has(championshipId)) {
      return res.status(404).json({ error: "Campeonato não encontrado." });
    }
    if (!canManageChampionship(u, championshipId)) {
      return res.status(403).json({ error: "Apenas a organização pode adicionar partidas." });
    }
  }
  if (championshipId && championships.get(championshipId)?.cancelledAt) {
    return res.status(409).json({ error: "Campeonato cancelado." });
  }
  if (championshipModel && [...games.values()].some(g => g.championshipId === championshipId && g.championshipModel)) {
    return res.status(409).json({ error: "O campeonato já tem uma partida modelo." });
  }
  try {
    const scheduledAt = championshipId === undefined || championshipModel ? undefined : parseSchedule(body.scheduledAt);
    if (body.duckChess !== undefined && typeof body.duckChess !== "boolean") {
      throw new Error("duckChess deve ser booleano");
    }
    let board: Board;
    let players: GamePlayer[];
    if (body.preset === "standard" || isRandom2DPreset(body.preset)) {
      board = body.preset === "standard" ? standard2D(body.duckChess) : random2D(body.preset, body.duckChess);
      players = Array.from({ length: 2 }, (_, i) => ({ id: i, userId: null, guestName: null }));
    } else {
      const dimensions = body.dimensions;
      if (
        typeof dimensions !== "number" ||
        !Number.isInteger(dimensions) ||
        dimensions < 2 ||
        dimensions > 4
      ) {
        throw new Error("dimensions deve ser inteiro entre 2 e 4");
      }
      const sizesRaw = body.sizes;
      if (
        !Array.isArray(sizesRaw) ||
        sizesRaw.length !== dimensions ||
        sizesRaw.some(
          (s): s is unknown =>
            typeof s !== "number" || !Number.isInteger(s) || s < 2
        )
      ) {
        throw new Error(
          `sizes deve ser array de ${dimensions} inteiros >= 2`
        );
      }
      const sizes = sizesRaw as number[];

      const numPlayers = body.numPlayers;
      if (
        typeof numPlayers !== "number" ||
        !Number.isInteger(numPlayers) ||
        numPlayers < 2 ||
        numPlayers > MAX_PLAYERS
      ) {
        throw new Error("numPlayers deve ser inteiro entre 2 e 24");
      }

      const promotions = parsePromotionArray(body.promotions, numPlayers, dimensions, sizes);
      const promotionOptions = parsePromotionOptionsArray(body.promotionOptions, numPlayers);
      const turnOrder = parseTurnOrder(body.turnOrder, numPlayers) ??
        Array.from({ length: numPlayers }, (_, i) => i);

      board = new Board({
        dimensions,
        duckChess: body.duckChess,
        sizes,
        numPlayers,
        promotions,
        promotionOptions,
        teams: body.teams,
        turnOrder,
      });

      players = Array.from({ length: numPlayers }, (_, i) => ({
        id: i,
        userId: null,
        guestName: null,
      }));

      // Peças iniciais opcionais (criador pode pré-posicionar; `wall` =
      // parede, player -1).
      for (const piece of body.pieces ?? []) {
        if (!piece || typeof piece !== "object") throw new Error("pecas: elemento invalido");
        const pos = parsePosition((piece as Record<string, unknown>).position);
        if (pos.length !== dimensions) {
          throw new Error(`position deve ter ${dimensions} coordenadas`);
        }
        const kind = parseKind((piece as Record<string, unknown>).kind);
        board.place(pos, {
          kind,
          player: parsePiecePlayer((piece as Record<string, unknown>).player, kind),
        });
      }
    }

    const numColors = board.numPlayers;
    const playerColors = parsePlayerColors(body.playerColors, numColors);
    const timeControl = parseTimeControl(body.timeControl);
    const rules = parseRules(body.rules, board.numPlayers, board.d, board.duckChess);
    if ((body.preset === "standard" || body.promotionOptions == null) &&
        board.d === 2 && board.numPlayers === 2 && isClassicalStart(board.snapshot(), rules)) {
      board.setPromotionOptions([CLASSIC_PROMOTIONS, CLASSIC_PROMOTIONS]);
    }

    const now = new Date().toISOString();
    const game: GameRecord = {
      id: crypto.randomUUID(),
      name:
        typeof body.gameName === "string" && body.gameName.trim()
          ? body.gameName.trim()
          : `Jogo ${board.d}D`,
      status: "pre",
      board,
      time: newTimeState(timeControl, board.numPlayers, Date.now()),
      creatorId: championshipId ? championships.get(championshipId)!.creatorId : u.id,
      championshipId,
      scheduledAt,
      championshipModel: championshipModel || undefined,
      reserveBot: championshipId ? championships.get(championshipId)?.reserveBot ?? null : null,
      players,
      playerColors,
      playerOutlineColors: Array<string | null>(numColors).fill(null),
      result: null,
      drawProposal: null,
      rules,
      scores: Array(board.numPlayers).fill(0),
      eliminated: [],
      scoreLog: [],
      lastMover: null,
      history: [],
      chat: [],
      chatBans: [],
      invitations: [],
      createdAt: now,
      startedAt: null,
      finishedAt: null,
      lastUpdatedAt: now,
    };
    games.set(game.id, game);
    // Criação persiste e avisa os clientes (a lista mudou).
    persist();
    notify({ type: "games" });
    res
      .status(201)
      .json({ ...summary(game), board: board.snapshot() });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : "erro" });
  }
});

app.get("/api/games/:id", (req: Request, res: Response) => {
  const g = games.get(req.params.id);
  if (!g) return res.status(404).json({ error: "jogo nao encontrado" });
  res.json({ ...summary(g), board: g.board.snapshot() });
});

app.post("/api/games/:id/entry", (req: Request, res: Response) => {
  const g = games.get(req.params.id);
  if (!g) return res.status(404).json({ error: "Partida não encontrada." });
  const u = findUserFromReq(req);
  if (!u) return res.status(401).json({ error: "Entre na sua conta." });
  const now = Date.now();
  applyNoShow(g, now);
  recordChampionshipEntry(g, u.id, now);
  res.json({ ...summary(g), board: g.board.snapshot() });
});

// Jogadas legais a partir de `from` (lê o tabuleiro público).
app.get("/api/games/:id/moves", (req: Request, res: Response) => {
  const g = games.get(req.params.id);
  if (!g) return res.status(404).json({ error: "jogo nao encontrado" });
  try {
    const from = parsePosition(req.query.from ?? "");
    res.json(
      g.board.legalMoves(from).map((m) => ({ from: [...m.from], to: [...m.to] }))
    );
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : "erro" });
  }
});

// Inscrição: usuário autenticado assume o slot (só antes do início).
// O criador pode se inscrever em um slot (tornando-se jogador).
app.post("/api/games/:id/register", (req: Request, res: Response) => {
  const g = games.get(req.params.id);
  if (!g) return res.status(404).json({ error: "jogo nao encontrado" });
  const u = findUserFromReq(req);
  if (!u) return res.status(401).json({ error: "usuario nao autenticado" });
  if (g.status !== "pre") {
    return res
      .status(403)
      .json({ error: "inscricao apenas antes do inicio do jogo" });
  }
  const slot = bodySlot(req);
  if (slot === null) {
    return res.status(400).json({ error: "slot deve ser inteiro" });
  }
  const p = g.players[slot];
  if (!p) {
    return res.status(400).json({ error: `slot fora do intervalo (0 a ${g.board.numPlayers - 1})` });
  }
  if (slotOccupied(p)) {
    return res.status(409).json({
      error: `slot ${slot} ja ocupado por ${playerNameOrEmpty(p)}`,
    });
  }
  const invitation = g.invitations.find(inv => inv.slot === slot);
  if (invitation || (g.championshipId && !isGameAdmin(u, g))) {
    return res.status(409).json({ error: "Esta vaga é preenchida por convite." });
  }
  if (g.players.some((p) => p.userId === u.id && p.guestName === null)) {
    return res.status(409).json({ error: "você ja tem um slot neste jogo" });
  }
  if (conflictingInvitation(g, u.id)) {
    return res.status(409).json({ error: SCHEDULE_CONFLICT });
  }
  p.userId = u.id;
  p.enteredAt = g.championshipId ? new Date().toISOString() : undefined;
  touch(g);
  res.json({ ...summary(g), board: g.board.snapshot() });
});

// Convidado (co-jogador do MESMO aparelho): o dono (criador ou jogador
// inscrito) nomeia um slot vazio em pre. O convidado não tem conta; o slot
// fica com o userId de quem o inscreveu, que joga por ele na tela.
// Body: { slot: number, name: string, botLevel?: BotLevel }
app.post("/api/games/:id/guest", (req: Request, res: Response) => {
  const g = games.get(req.params.id);
  if (!g) return res.status(404).json({ error: "jogo nao encontrado" });
  const u = findUserFromReq(req);
  if (!u) return res.status(401).json({ error: "usuario nao autenticado" });
  if (!isGameAdmin(u, g) && (g.championshipId || !isRegisteredPlayer(u, g))) {
    return res
      .status(403)
      .json({ error: "apenas o criador ou jogadores inscritos podem convidar" });
  }
  if (g.status !== "pre") {
    return res
      .status(403)
      .json({ error: "convidados apenas antes do inicio do jogo" });
  }
  const body = req.body ?? {};
  const level = parseBotLevel(body.botLevel);
  if (body.botLevel !== undefined && !level) {
    return res.status(400).json({ error: "Nível de bot inválido." });
  }
  if (level === "stockfish" && !gameSupportsStockfish(g)) {
    return res.status(400).json({ error: STOCKFISH_SETUP_ERROR });
  }
  const style: unknown = body.botStyle;
  if (style !== undefined && (!hasDeepSearch(level) || !isBotStyle(style))) {
    return res.status(400).json({ error: "Escolha um estilo válido para os níveis 4 e 5." });
  }
  const thinkMs: unknown = body.botThinkMs;
  if (thinkMs !== undefined && (!level || !isBotBudget(thinkMs))) {
    return res.status(400).json({ error: "O bot aceita um tempo de 0,1 a 60 segundos em passos de 0,05 s." });
  }
  const nodeLimit: unknown = body.botNodeLimit;
  if (nodeLimit !== undefined && nodeLimit !== null && (!hasDeepSearch(level) || !isStrategistNodeLimit(nodeLimit))) {
    return res.status(400).json({ error: "Limite de nós inválido." });
  }
  const name = (typeof body.name === "string" ? body.name.trim() : "") ||
    (level ? "Bot" : "");
  if (!name || name.length > 50) {
    return res
      .status(400)
      .json({ error: "nome do convidado deve ter entre 1 e 50 caracteres" });
  }
  const slot = bodySlot(req);
  if (slot === null) {
    return res.status(400).json({ error: "slot deve ser inteiro" });
  }
  const p = g.players[slot];
  if (!p) {
    return res.status(400).json({ error: `slot fora do intervalo (0 a ${g.board.numPlayers - 1})` });
  }
  if (slotOccupied(p)) {
    return res
      .status(409)
      .json({ error: `slot ${slot} ja ocupado por ${playerNameOrEmpty(p)}` });
  }
  if (g.invitations.some(inv => inv.slot === slot)) {
    return res.status(409).json({ error: "Esta vaga está reservada por um convite." });
  }
  if (conflictingInvitation(g, u.id)) {
    return res.status(409).json({ error: SCHEDULE_CONFLICT });
  }
  p.userId = u.id;
  p.enteredAt = g.championshipId ? new Date().toISOString() : undefined;
  p.guestName = name;
  p.botLevel = level;
  p.botStyle = style;
  p.botThinkMs = thinkMs;
  p.botNodeLimit = nodeLimit ?? undefined;
  touch(g);
  res.json({ ...summary(g), board: g.board.snapshot() });
});

app.post("/api/games/:id/bot-time", (req: Request, res: Response) => {
  const g = games.get(req.params.id);
  if (!g) return res.status(404).json({ error: "Jogo não encontrado." });
  const user = findUserFromReq(req);
  if (!user) return res.status(401).json({ error: "Usuário não autenticado." });
  const slot = bodySlot(req);
  const bot = slot === null ? undefined : g.players[slot];
  if (!bot || bot.userId !== user.id || !bot.botLevel) {
    return res.status(403).json({ error: "Só o responsável pelo bot pode alterar sua configuração." });
  }
  if (g.status === "finished") return res.status(409).json({ error: "Jogo finalizado." });
  const thinkMs: unknown = req.body?.botThinkMs;
  if (!isBotBudget(thinkMs)) {
    return res.status(400).json({ error: "Escolha um tempo de 0,1 a 60 segundos em passos de 0,05 s." });
  }
  const requestedNodes: unknown = req.body?.botNodeLimit;
  if (requestedNodes !== undefined && requestedNodes !== null && (!hasDeepSearch(bot.botLevel) || !isStrategistNodeLimit(requestedNodes))) {
    return res.status(400).json({ error: "Limite de nós inválido." });
  }
  const nodeLimit = requestedNodes === undefined ? bot.botNodeLimit : requestedNodes ?? undefined;
  const style: unknown = req.body?.botStyle === undefined ? bot.botStyle : req.body.botStyle;
  if (style !== undefined && (!hasDeepSearch(bot.botLevel) || !isBotStyle(style))) {
    return res.status(400).json({ error: "Escolha um estilo válido para os níveis 4 e 5." });
  }
  if (bot.botThinkMs !== thinkMs || bot.botNodeLimit !== nodeLimit || bot.botStyle !== style) {
    bot.botStyle = style;
    bot.botThinkMs = thinkMs;
    bot.botNodeLimit = nodeLimit;
    botDispatcher.invalidate(g.id, bot.id);
    touch(g);
  }
  res.json({ ...summary(g), board: g.board.snapshot() });
});

// Desinscrição (só antes do início): libera o slot.
app.post("/api/games/:id/unregister", (req: Request, res: Response) => {
  const g = games.get(req.params.id);
  if (!g) return res.status(404).json({ error: "jogo nao encontrado" });
  const u = findUserFromReq(req);
  if (!u) return res.status(401).json({ error: "usuario nao autenticado" });
  if (g.status !== "pre") {
    return res
      .status(403)
      .json({ error: "desinscricao apenas antes do inicio" });
  }
  // Liberação por número: só o dono do slot (próprio ou convidado próprio).
  const slot = bodySlot(req);
  if (slot !== null) {
    const ps = g.players[slot];
    if (!ps) {
      return res.status(400).json({ error: `slot fora do intervalo (0 a ${g.board.numPlayers - 1})` });
    }
    if (ps.reserveCalled) return res.status(409).json({ error: "O bot reserva já ocupa esta vaga." });
    if (ps.userId !== u.id && !(g.championshipId && isGameAdmin(u, g))) {
      return res
        .status(403)
        .json({ error: "só o dono do slot pode liberá-lo" });
    }
    ps.userId = null;
    ps.enteredAt = undefined;
    ps.guestName = null;
    delete ps.mergedAccount;
    delete ps.botLevel;
    delete ps.botStyle;
    delete ps.botThinkMs;
    delete ps.botNodeLimit;
    touch(g);
    return res.json({ ...summary(g), board: g.board.snapshot() });
  }
  const p = g.players.find((x) => x.userId === u.id && x.guestName === null && !x.reserveCalled);
  if (!p) {
    return res.status(404).json({ error: "você não tem slot neste jogo" });
  }
  p.userId = null;
  p.enteredAt = undefined;
  touch(g);
  res.json({ ...summary(g), board: g.board.snapshot() });
});

// ---------- Convites (só em `pre`) ----------
// O criador convida um usuário cadastrado a ocupar um slot vazio. O convite
// persiste até ser aceito ou o jogo ficar com todos os slots preenchidos
// (prune em `touch` tira convites de slot ocupado/jogo cheio/jogo fora de pre).
interface PublicInvite {
  id: string;
  userId: string;
  userName: string;
  slot: number;
  invitedAt: string;
}

function publicInvites(g: GameRecord): PublicInvite[] {
  return g.invitations.map((inv) => ({
    id: inv.id,
    userId: inv.userId,
    userName: playerName(inv.userId),
    slot: inv.slot,
    invitedAt: inv.invitedAt,
  }));
}

// Lista de usuários cadastrados (id + nome) — autenticado; alimentado o picker
// de convidado do criador. Não expõe senhas/ids além do necessário.
app.get("/api/users", (req: Request, res: Response) => {
  const u = findUserFromReq(req);
  if (!u) return res.status(401).json({ error: "usuario nao autenticado" });
  const list = [...users.values()]
    .map((x) => ({ id: x.id, name: x.name }))
    .sort((a, b) => a.name.localeCompare(b.name));
  res.json(list);
});

// Convites do jogo (só o criador/admin o criador consegue ver; são privados).
app.get("/api/games/:id/invites", (req: Request, res: Response) => {
  const g = games.get(req.params.id);
  if (!g) return res.status(404).json({ error: "jogo nao encontrado" });
  const u = findUserFromReq(req);
  if (!u) return res.status(401).json({ error: "usuario nao autenticado" });
  if (!isGameAdmin(u, g)) {
    return res
      .status(403)
      .json({ error: "so o criador ou o admin pode ver os convites" });
  }
  res.json({ invitations: publicInvites(g) });
});

// Convida um usuário cadastrado a ocupar um slot vazio (só em pre).
// Body: { userId: string, slot: number }
app.post("/api/games/:id/invites", (req: Request, res: Response) => {
  const g = games.get(req.params.id);
  if (!g) return res.status(404).json({ error: "jogo nao encontrado" });
  const u = findUserFromReq(req);
  if (!u) return res.status(401).json({ error: "usuario nao autenticado" });
  if (!isGameAdmin(u, g)) {
    return res
      .status(403)
      .json({ error: "so o criador ou o admin pode convidar" });
  }
  if (g.status !== "pre") {
    return res.status(409).json({ error: "convites so sao permitidos em pre" });
  }
  const body = req.body ?? {};
  const userId = typeof body.userId === "string" ? body.userId : "";
  if (!userId) {
    return res.status(400).json({ error: "informe o userId" });
  }
  const slot = body.slot;
  if (!Number.isInteger(slot) || slot < 0 || slot >= g.players.length) {
    return res.status(400).json({ error: "slot invalido" });
  }
  const target = users.get(userId);
  if (!target) {
    return res.status(404).json({ error: "usuario nao encontrado" });
  }
  if (userId === g.creatorId) {
    return res.status(400).json({ error: "o criador nao pode ser convidado" });
  }
  if (g.players.some((p) => p.userId === userId && p.guestName === null)) {
    return res
      .status(409)
      .json({ error: "usuario ja esta inscrito neste jogo" });
  }
  if (g.invitations.some((i) => i.userId === userId)) {
    return res
      .status(409)
      .json({ error: "usuario ja foi convidado neste jogo" });
  }
  const p = g.players[slot as number];
  if (slotOccupied(p)) {
    return res
      .status(409)
      .json({ error: `slot ${slot} ja ocupado por ${playerNameOrEmpty(p)}` });
  }
  if (g.invitations.some(inv => inv.slot === slot)) {
    return res.status(409).json({ error: "Esta vaga já tem um convite pendente." });
  }
  if (conflictingInvitation(g, userId)) {
    return res.status(409).json({ error: SCHEDULE_CONFLICT });
  }
  g.invitations = [
    ...g.invitations,
    {
      id: crypto.randomUUID(),
      userId,
      slot: slot as number,
      invitedAt: new Date().toISOString(),
    },
  ];
  touch(g, true);
  res.status(201).json({ invitations: publicInvites(g) });
});

// Revoga o convite de um usuário (só o criador/admin).
app.delete("/api/games/:id/invites/:userId", (req: Request, res: Response) => {
  const g = games.get(req.params.id);
  if (!g) return res.status(404).json({ error: "jogo nao encontrado" });
  const u = findUserFromReq(req);
  if (!u) return res.status(401).json({ error: "usuario nao autenticado" });
  if (!isGameAdmin(u, g)) {
    return res
      .status(403)
      .json({ error: "so o criador ou o admin pode gerenciar convites" });
  }
  const target = req.params.userId;
  const before = g.invitations.length;
  g.invitations = g.invitations.filter((i) => i.userId !== target);
  if (g.invitations.length === before) {
    return res.status(404).json({ error: "convite nao encontrado" });
  }
  touch(g, true);
  res.json({ invitations: publicInvites(g) });
});

// Convites do usuário logado (lista plana, mais recentes primeiro). A home
// principal usa isso p/ destacar os convites pendentes.
app.get("/api/invitations", (req: Request, res: Response) => {
  const u = findUserFromReq(req);
  if (!u) return res.status(401).json({ error: "usuario nao autenticado" });
  const list: Array<{
    id: string;
    gameId: string;
    gameName: string;
    status: GameStatus;
    d: number;
    sizes: number[];
    numPlayers: number;
    slot: number;
    creatorId: string;
    creatorName: string;
    scheduledAt?: string;
    invitedAt: string;
  }> = [];
  for (const g of games.values()) {
    if (g.status !== "pre" || (g.championshipId && championships.get(g.championshipId)?.cancelledAt)) continue;
    for (const inv of g.invitations) {
      if (inv.userId !== u.id) continue;
      // Convite pendurado num jogo que por algum motivo ja saiu de pre.
      list.push({
        id: inv.id,
        gameId: g.id,
        gameName: g.name,
        status: g.status,
        d: g.board.d,
        sizes: [...g.board.sizes],
        numPlayers: g.board.numPlayers,
        slot: inv.slot,
        creatorId: g.creatorId,
        creatorName: playerName(g.creatorId),
        scheduledAt: g.scheduledAt,
        invitedAt: inv.invitedAt,
      });
    }
  }
  list.sort((a, b) => b.invitedAt.localeCompare(a.invitedAt));
  res.json(list);
});

// Aceitar um convite: ocupa o slot indicado e inscreve o usuário no jogo.
// Body vazio; retorna o jogo (summary + board, como /register).
app.post("/api/invitations/:id/accept", (req: Request, res: Response) => {
  const u = findUserFromReq(req);
  if (!u) return res.status(401).json({ error: "usuario nao autenticado" });
  let g: GameRecord | null = null;
  let inv: Invitation | null = null;
  for (const gg of games.values()) {
    const found = gg.invitations.find((i) => i.id === req.params.id);
    if (found) {
      g = gg;
      inv = found;
      break;
    }
  }
  if (!g || !inv) {
    return res.status(404).json({ error: "convite nao encontrado" });
  }
  if (inv.userId !== u.id) {
    return res.status(403).json({ error: "nao e seu convite" });
  }
  applyNoShow(g, Date.now());
  if (!g.invitations.some(i => i.id === inv!.id)) return res.status(409).json({ error: "O convite expirou." });
  if (g.status !== "pre" || (g.championshipId && championships.get(g.championshipId)?.cancelledAt)) {
    return res
      .status(409)
      .json({ error: "O convite expirou." });
  }
  const p = g.players[inv.slot];
  if (!p || slotOccupied(p)) {
    // Slot ocupado enquanto o convite pendurava: o convite morreu.
    g.invitations = g.invitations.filter((i) => i.id !== inv!.id);
    touch(g, true);
    return res
      .status(409)
      .json({ error: "slot ocupado — convite expirado" });
  }
  p.userId = u.id;
  p.enteredAt = g.championshipId ? new Date().toISOString() : undefined;
  p.guestName = inv.guestName ?? null;
  if (inv.guestName) p.mergedAccount = true;
  g.invitations = g.invitations.filter((i) => i.id !== inv.id);
  touch(g, true);
  res.json({ ...summary(g), board: g.board.snapshot() });
});

// Plano de promoção de um slot: apenas o criador, antes do início.
// Body: { slot: number, promotion: {axis,value} | null }
app.post("/api/games/:id/promotion", (req: Request, res: Response) => {
  const g = games.get(req.params.id);
  if (!g) return res.status(404).json({ error: "jogo nao encontrado" });
  const u = findUserFromReq(req);
  if (!u) return res.status(401).json({ error: "usuario nao autenticado" });
  if (!isGameAdmin(u, g)) {
    return res.status(403).json({ error: "apenas o criador define promocoes" });
  }
  if (g.status !== "pre") {
    return res
      .status(403)
      .json({ error: "promocoes travadas: jogo ja iniciado" });
  }
  const body = req.body ?? {};
  const slot = bodySlot(req);
  if (slot === null) {
    return res.status(400).json({ error: "slot deve ser inteiro" });
  }
  try {
    if (slot >= g.board.numPlayers) {
      throw new Error(`slot fora do intervalo (0 a ${g.board.numPlayers - 1})`);
    }
    const p = parsePromotion(body.promotion, g.board.d, g.board.sizes);
    const promotions = [...g.board.promotions];
    promotions[slot] = p;
    g.board.setPromotions(promotions);
    touch(g);
    res.json({ ...summary(g), board: g.board.snapshot() });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : "erro" });
  }
});

// Peças de promoção de um slot (quais peças o peão pode se tornar):
// apenas o criador, antes do início. Body: { slot: number, options: PieceKind[] }
// (subconjeto não vazio de PROMOTION_KINDS — rei/peão/parede nunca).
app.post("/api/games/:id/promotionOptions", (req: Request, res: Response) => {
  const g = games.get(req.params.id);
  if (!g) return res.status(404).json({ error: "jogo nao encontrado" });
  const u = findUserFromReq(req);
  if (!u) return res.status(401).json({ error: "usuario nao autenticado" });
  if (!isGameAdmin(u, g)) {
    return res
      .status(403)
      .json({ error: "apenas o criador define opcoes de promocao" });
  }
  if (g.status !== "pre") {
    return res
      .status(403)
      .json({ error: "opcoes de promocao travadas: jogo ja iniciado" });
  }
  const body = req.body ?? {};
  const slot = bodySlot(req);
  if (slot === null) {
    return res.status(400).json({ error: "slot deve ser inteiro" });
  }
  try {
    if (slot >= g.board.numPlayers) {
      throw new Error(`slot fora do intervalo (0 a ${g.board.numPlayers - 1})`);
    }
    const options = parsePromotionOptions(body.options);
    const all = [...g.board.promotionOptions];
    all[slot] = options;
    g.board.setPromotionOptions(all);
    touch(g);
    res.json({ ...summary(g), board: g.board.snapshot() });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : "erro" });
  }
});

app.post("/api/games/:id/classic-promotions", (req: Request, res: Response) => {
  const g = games.get(req.params.id);
  if (!g) return res.status(404).json({ error: "Partida não encontrada." });
  const user = findUserFromReq(req);
  if (!user) return res.status(401).json({ error: "Entre na sua conta." });
  if (!isGameAdmin(user, g)) return res.status(403).json({ error: "Apenas o criador define as promoções." });
  if (g.status !== "pre" || !isClassicalStart(g.board.snapshot(), g.rules)) {
    return res.status(409).json({ error: "Use as promoções clássicas numa formação clássica antes de iniciar." });
  }
  const previous = g.board.promotionOptions;
  const updatedAt = g.lastUpdatedAt;
  g.board.setPromotionOptions([CLASSIC_PROMOTIONS, CLASSIC_PROMOTIONS]);
  try {
    touch(g);
  } catch (error) {
    g.board.setPromotionOptions(previous);
    g.lastUpdatedAt = updatedAt;
    throw error;
  }
  res.json({ ...summary(g), board: g.board.snapshot() });
});

// (mantido por compatibilidade) — body: { promotions: (null|{axis,value})[] }
app.post("/api/games/:id/promotions", (req: Request, res: Response) => {
  const g = games.get(req.params.id);
  if (!g) return res.status(404).json({ error: "jogo nao encontrado" });
  const u = findUserFromReq(req);
  if (!u) return res.status(401).json({ error: "usuario nao autenticado" });
  if (!isGameAdmin(u, g)) {
    return res.status(403).json({ error: "apenas o criador define promocoes" });
  }
  if (g.status !== "pre") {
    return res
      .status(403)
      .json({ error: "promocoes travadas: jogo ja iniciado" });
  }
  try {
    const promotions = parsePromotionArray(
      req.body?.promotions,
      g.board.numPlayers,
      g.board.d,
      g.board.sizes
    );
    g.board.setPromotions(promotions);
    touch(g);
    res.json({ ...summary(g), board: g.board.snapshot() });
  } catch (err) {
    res
      .status(400)
      .json({ error: err instanceof Error ? err.message : "erro" });
  }
});

app.post("/api/games/:id/teams", (req: Request, res: Response) => {
  const g = games.get(req.params.id);
  if (!g) return res.status(404).json({ error: "Jogo não encontrado." });
  const user = findUserFromReq(req);
  if (!user) return res.status(401).json({ error: "Usuário não autenticado." });
  if (!isGameAdmin(user, g) || g.status !== "pre") {
    return res.status(403).json({ error: "Só o criador pode definir times antes do início." });
  }
  try {
    g.board.setTeams(req.body?.teams);
  } catch (err) {
    return res.status(400).json({ error: err instanceof Error ? err.message : "Times inválidos." });
  }
  touch(g);
  res.json({ ...summary(g), board: g.board.snapshot() });
});

app.post("/api/games/:id/reorder", (req: Request, res: Response) => {
  const g = games.get(req.params.id);
  if (!g) return res.status(404).json({ error: "jogo nao encontrado" });
  const u = findUserFromReq(req);
  if (!u) return res.status(401).json({ error: "usuario nao autenticado" });
  if (!isGameAdmin(u, g)) {
    return res.status(403).json({ error: "apenas o criador pode reordenar" });
  }
  if (g.status !== "pre") {
    return res
      .status(403)
      .json({ error: "ordem de turnos travada: jogo ja iniciado" });
  }
  try {
    const order = parseTurnOrder(req.body?.turnOrder, g.board.numPlayers);
    if (!order) throw new Error("turnOrder inválido");
    g.board.setTurnOrder(order);
    touch(g);
    res.json({ ...summary(g), board: g.board.snapshot() });
  } catch (err) {
    res
      .status(400)
      .json({ error: err instanceof Error ? err.message : "erro" });
  }
});

// Aleatoriza a ordem de turnos: apenas o criador, antes do início.
app.post("/api/games/:id/shuffle", (req: Request, res: Response) => {
  const g = games.get(req.params.id);
  if (!g) return res.status(404).json({ error: "jogo nao encontrado" });
  const u = findUserFromReq(req);
  if (!u) return res.status(401).json({ error: "usuario nao autenticado" });
  if (!isGameAdmin(u, g)) {
    return res.status(403).json({ error: "apenas o criador pode aleatorizar" });
  }
  if (g.status !== "pre") {
    return res
      .status(403)
      .json({ error: "ordem de turnos travada: jogo ja iniciado" });
  }
  const order = shuffleArray(g.board.turnOrder);
  g.board.setTurnOrder(order);
  touch(g);
  res.json({ ...summary(g), board: g.board.snapshot() });
});

// Cores por jogo: qualquer jogador inscrito (ou o criador), pre ou ativo.
// O editor envia apenas os campos alterados de cada slot em edits.
// Clientes antigos ainda podem enviar o array playerColors inteiro.
app.post("/api/games/:id/playerColors", (req: Request, res: Response) => {
  const g = games.get(req.params.id);
  if (!g) return res.status(404).json({ error: "jogo nao encontrado" });
  const u = findUserFromReq(req);
  if (!u) return res.status(401).json({ error: "usuario nao autenticado" });
  if (!isGameAdmin(u, g) && !isRegisteredPlayer(u, g)) {
    return res
      .status(403)
      .json({ error: "apenas jogadores do jogo definem as cores" });
  }
  if (g.status === "finished") {
    return res.status(403).json({ error: "cores travadas: jogo ja finalizado" });
  }
  try {
    const edits: unknown = req.body?.edits;
    if (edits === undefined) {
      g.playerColors = parsePlayerColors(req.body?.playerColors, g.board.numPlayers);
      touch(g);
    } else {
      if (!Array.isArray(edits)) throw new Error("edits deve ser um array");
      const updated = {
        ...g,
        playerColors: [...g.playerColors],
        playerOutlineColors: [...g.playerOutlineColors],
      };
      for (const edit of edits) {
        if (!edit || !Number.isInteger(edit.slot) || edit.slot < 0 || edit.slot >= g.board.numPlayers) {
          throw new Error("slot inválido");
        }
        const { slot, color, outline } = edit;
        if (color !== undefined) {
          updated.playerColors[slot] = parsePlayerColor(color);
        }
        if (outline !== undefined) {
          if (outline !== null && !isPlayerOutlineColor(outline)) {
            throw new Error("silhueta inválida (use #rrggbb, fill ou null)");
          }
          updated.playerOutlineColors[slot] = outline;
        }
      }
      // Persiste antes de anunciar a mudança. A aparência não altera o tabuleiro.
      saveState(
        [...users.values()],
        [...games.values()].map((game) => game === g ? updated : game),
        [...templates.values()],
        [...transfers.values()],
      );
      g.playerColors = updated.playerColors;
      g.playerOutlineColors = updated.playerOutlineColors;
      notify({ type: "game", id: g.id });
    }
    res.json({ ...summary(g), board: g.board.snapshot() });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : "erro" });
  }
});

function shuffleArray<T>(arr: readonly T[]): T[] {
  const out = [...arr];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

// Controles de tempo: apenas o criador, antes do início (recria o estado do
// relógio do zero). Body = { timeControl: TimeControl }.
app.post("/api/games/:id/timeControl", (req: Request, res: Response) => {
  const g = games.get(req.params.id);
  if (!g) return res.status(404).json({ error: "jogo nao encontrado" });
  const u = findUserFromReq(req);
  if (!u) return res.status(401).json({ error: "usuario nao autenticado" });
  if (!isGameAdmin(u, g)) {
    return res
      .status(403)
      .json({ error: "apenas o criador define os controles de tempo" });
  }
  if (g.status !== "pre") {
    return res.status(403).json({ error: "tempo travado: jogo ja iniciado" });
  }
  try {
    g.time = newTimeState(
      parseTimeControl(req.body?.timeControl),
      g.board.numPlayers,
      Date.now()
    );
    touch(g);
    res.json({ ...summary(g), board: g.board.snapshot() });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : "erro" });
  }
});

// Regras de vitória/xeque: apenas o criador, antes do início. Body =
// GameRules (parcial; ausente = padrão). Reseta pontuação/eliminações
// (em pre ainda não houve jogo).
app.post("/api/games/:id/rules", (req: Request, res: Response) => {
  const g = games.get(req.params.id);
  if (!g) return res.status(404).json({ error: "jogo nao encontrado" });
  const u = findUserFromReq(req);
  if (!u) return res.status(401).json({ error: "usuario nao autenticado" });
  if (!isGameAdmin(u, g)) {
    return res
      .status(403)
      .json({ error: "apenas o criador define as regras de vitória" });
  }
  if (g.status !== "pre") {
    return res.status(403).json({ error: "regras travadas: jogo ja iniciado" });
  }
  try {
    g.rules = parseRules(req.body?.rules, g.board.numPlayers, g.board.d, g.board.duckChess);
    g.scores = Array(g.board.numPlayers).fill(0);
    g.eliminated = [];
    g.scoreLog = [];
    g.lastMover = null;
    syncInert(g);
    touch(g);
    res.json({ ...summary(g), board: g.board.snapshot() });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : "erro" });
  }
});

// Início: apenas o criador. Exige todos os slots preenchidos, todas as
// promoções definidas e nenhum peão sobre o próprio plano.
app.post("/api/games/:id/start", (req: Request, res: Response) => {
  const g = games.get(req.params.id);
  if (!g) return res.status(404).json({ error: "jogo nao encontrado" });
  const u = findUserFromReq(req);
  if (!u) return res.status(401).json({ error: "usuario nao autenticado" });
  if (!isGameAdmin(u, g)) {
    return res.status(403).json({ error: "apenas o criador pode iniciar o jogo" });
  }
  if (g.status !== "pre") return res.status(409).json({ error: "jogo ja iniciado" });

  if (g.scheduledAt) return res.status(409).json({ error: "Esta partida inicia pelo agendamento." });
  const blocker = startBlocker(g);
  if (blocker) return res.status(400).json({ error: blocker });
  startGame(g, Date.now());
  res.json({ ...summary(g), board: g.board.snapshot() });
});

function startBlocker(g: GameRecord, now = Date.now()): string | null {
  if (g.championshipModel) return "Esta partida é o modelo do campeonato.";
  if (g.championshipId && championships.get(g.championshipId)?.cancelledAt) return "Campeonato cancelado.";
  if (g.fixture?.sources.some(source => typeof source !== "string") &&
      !g.invitations.length && !g.players.some(slotOccupied)) return "Aguardando a classificação da rodada anterior.";
  const emptySlots = g.players.filter(p => !slotOccupied(p)).map(p => p.id + 1);
  if (emptySlots.length) return "Preencha as vagas " + emptySlots.join(", ") + ".";
  if (g.championshipId && (!g.scheduledAt || Date.parse(g.scheduledAt) <= now)) {
    const players = scheduledPlayers(g);
    for (const active of games.values()) {
      if (active.status !== "active" || active.championshipId !== g.championshipId) continue;
      if (active.players.some(p => p.userId && players.has(p.userId) &&
          !p.reserveTakenOver && !active.time.flagged[p.id] && !active.eliminated.includes(p.id))) {
        return "Aguardando jogadores que ainda estão em outra partida do campeonato.";
      }
    }
  }
  return modelBlocker(g);
}

function modelBlocker(g: GameRecord): string | null {
  if ((g.reserveBot?.level === "stockfish" || g.players.some(p => p.botLevel === "stockfish")) &&
      !gameSupportsStockfish(g)) return STOCKFISH_SETUP_ERROR;
  if (!g.board.allPromotionsDefined()) return "Defina o plano de promoção de todos os jogadores.";
  if (g.board.hasPawnOnOwnPlane()) return "Um peão está sobre o próprio plano de promoção.";
  const kingOwners = g.board.turnOrder.filter(p => g.board.hasKing(p));
  if (g.rules.victory === "lastKing" && kingOwners.length !== g.board.numPlayers) {
    return "Todos os jogadores precisam de um rei.";
  }
  if (g.rules.victory === "score" && kingOwners.length === 0) {
    return "A partida por pontuação precisa de pelo menos um rei.";
  }
  if (g.board.duckChess && g.board.numPlayers > 2 && g.board.turnOrder.some(player =>
    [...g.board.iterPieces(player)].filter(([, piece]) => piece.kind === "king").length > 1)) {
    return "No modo Pato, cada jogador precisa de exatamente um rei.";
  }
  return null;
}

function startGame(g: GameRecord, now: number): void {
  if (g.players.some(p => p.reserveCalled)) {
    g.time.reservePaused = g.players.map(p => p.reserveTakenOver === true);
    for (const p of g.players) if (p.reserveCalled) g.time.remainingMs[p.id] = 0;
  }
  g.board.setCurrentPlayer(g.board.turnOrder[0]);
  g.time.updatedAt = now;
  g.status = "active";
  g.startedAt = new Date(now).toISOString();
  syncInert(g);
  // O primeiro jogador pode já estar sem lances (ex.: sem peças): resolve.
  resolveGame(g);
  checkEnd(g);
  pushEndHistory(g);
  touch(g);
}

// Desistir (unilateral): jogadores inscritos (ou o criador) em jogo em
// andamento. Registra o vencedor (próximo da vez) e encerra.
app.post("/api/games/:id/finish", (req: Request, res: Response) => {
  const g = games.get(req.params.id);
  if (!g) return res.status(404).json({ error: "jogo nao encontrado" });
  const u = findUserFromReq(req);
  if (!u) return res.status(401).json({ error: "usuario nao autenticado" });
  if (!isRegisteredPlayer(u, g) && !isGameAdmin(u, g)) {
    return res
      .status(403)
      .json({ error: "apenas jogadores inscritos podem finalizar" });
  }
  if (g.status !== "active") {
    return res.status(409).json({ error: "jogo nao em andamento" });
  }
  const slot = g.players.find((p) => p.userId === u.id &&
    !p.reserveTakenOver && (!(g.board.duckChess || g.board.teams) || canVoteForDraw(g, p.id)));
  if (!slot && !isGameAdmin(u, g)) {
    return res.status(403).json({ error: "você está fora do jogo" });
  }
  const by = slot?.id ?? null;
  recordResult(g, {
    type: "resign",
    by,
    winner: resignWinner(g, by), // pula jogadores flagados
    at: new Date().toISOString(),
  });
  pushEndHistory(g);
  touch(g);
  res.json({ ...summary(g), board: g.board.snapshot() });
});

function canVoteForDraw(g: GameRecord, player: number): boolean {
  return !g.time.flagged[player] && !g.players[player]?.reserveTakenOver && (!(g.board.duckChess || g.board.teams) || !g.eliminated.includes(player));
}

// Empate: propor (só quem tem slot). Uma proposta por vez; quem joga um lance
// invalida a proposta pendente.
app.post("/api/games/:id/draw", (req: Request, res: Response) => {
  const g = games.get(req.params.id);
  if (!g) return res.status(404).json({ error: "jogo nao encontrado" });
  const u = findUserFromReq(req);
  if (!u) return res.status(401).json({ error: "usuario nao autenticado" });
  if (g.status !== "active") {
    return res.status(409).json({ error: "jogo nao em andamento" });
  }
  const slot = g.players.find((p) => p.userId === u.id && canVoteForDraw(g, p.id));
  if (!slot) {
    return res
      .status(403)
      .json({ error: "apenas jogadores inscritos podem propor empate" });
  }
  if (g.drawProposal) {
    return res
      .status(409)
      .json({ error: "já existe uma proposta de empate pendente" });
  }
  g.drawProposal = { by: slot.id, byUserId: u.id, accepts: [], at: new Date().toISOString() };
  touch(g);
  res.json({ ...summary(g), board: g.board.snapshot() });
});

// Empate: aceitar. O aceite cobre TODOS os slots do usuário (inclui
// convidados). Termina quando todos os slots de usuários diferentes do
// proponente aceitarem.
app.post("/api/games/:id/draw/accept", (req: Request, res: Response) => {
  const g = games.get(req.params.id);
  if (!g) return res.status(404).json({ error: "jogo nao encontrado" });
  const u = findUserFromReq(req);
  if (!u) return res.status(401).json({ error: "usuario nao autenticado" });
  if (g.status !== "active" || !g.drawProposal) {
    return res
      .status(409)
      .json({ error: "nenhuma proposta de empate pendente" });
  }
  const slots = g.players.filter((p) => p.userId === u.id);
  if (slots.length === 0) {
    return res
      .status(403)
      .json({ error: "apenas jogadores inscritos podem aceitar" });
  }
  if (!slots.some((p) => canVoteForDraw(g, p.id))) {
    return res
      .status(403)
      .json({ error: "você está fora do jogo" });
  }
  const prop = g.drawProposal;
  if (prop.byUserId === u.id) {
    return res
      .status(400)
      .json({ error: "o proponente não pode aceitar a própria proposta" });
  }
  // Aceite cobre os slots ATIVOS do usuário (convidados incluídos; flagados não contam).
  const activeSlots = slots.filter((p) => canVoteForDraw(g, p.id));
  const accepts = [...new Set([...prop.accepts, ...activeSlots.map((p) => p.id)])];
  const pending = g.players
    .filter((p) => p.userId !== prop.byUserId && canVoteForDraw(g, p.id))
    .map((p) => p.id);
  if (pending.every((id) => accepts.includes(id))) {
    recordResult(g, { type: "draw", at: new Date().toISOString() });
  } else {
    g.drawProposal = { ...prop, accepts };
  }
  pushEndHistory(g);
  touch(g);
  res.json({ ...summary(g), board: g.board.snapshot() });
});

// Empate: rejeitar (ou cancelar, se for o proponente). Qualquer jogador
// inscrito pode rejeitar — uma rejeição mata a proposta.
app.post("/api/games/:id/draw/reject", (req: Request, res: Response) => {
  const g = games.get(req.params.id);
  if (!g) return res.status(404).json({ error: "jogo nao encontrado" });
  const u = findUserFromReq(req);
  if (!u) return res.status(401).json({ error: "usuario nao autenticado" });
  if (g.status !== "active" || !g.drawProposal) {
    return res
      .status(409)
      .json({ error: "nenhuma proposta de empate pendente" });
  }
  if (!g.players.some((p) => p.userId === u.id && canVoteForDraw(g, p.id))) {
    return res
      .status(403)
      .json({ error: "apenas jogadores inscritos podem rejeitar" });
  }
  g.drawProposal = null;
  touch(g);
  res.json({ ...summary(g), board: g.board.snapshot() });
});

// Movimento: o dono do slot atual joga — slot próprio ou convidado que ele
// inscreveu (mesmo aparelho); cada jogador joga os próprios convidados.
app.post("/api/games/:id/move", (req: Request, res: Response) => {
  const g = games.get(req.params.id);
  if (!g) return res.status(404).json({ error: "jogo nao encontrado" });
  const u = findUserFromReq(req);
  if (!u) return res.status(401).json({ error: "usuario nao autenticado" });
  const now = Date.now();
  applyNoShow(g, now);
  if (g.status !== "active") {
    return res.status(403).json({ error: g.status === "finished" ? "jogo finalizado" : "jogo ainda nao iniciou" });
  }
  const slot = g.players[g.board.currentPlayer];
  const body = req.body ?? {};
  if (slot?.reserveTakenOver) {
    if (!botDispatcher.permits(g, u.id, body.botJobId, true)) {
      return res.status(403).json({ error: "A jogada do reserva exige uma atribuição válida." });
    }
  } else {
    if (slot?.userId !== u.id) return res.status(403).json({ error: "não é o seu turno" });
    if (slot.botLevel && !botDispatcher.permits(g, u.id, body.botJobId)) {
      return res.status(409).json({ error: "O turno do bot precisa de uma atribuição válida." });
    }
    if (!slot.botLevel && body.botJobId !== undefined) {
      return res.status(409).json({ error: "Esta vaga não pertence a um bot." });
    }
  }
  try {
    const board = g.board;
    const t = g.time;
    const cur = board.currentPlayer;
    const expected = body.expectedTurn;
    if (expected !== undefined &&
        (expected?.player !== cur || expected?.historyLength !== g.history.length)) {
      return res.status(409).json({ error: "A posição mudou antes de receber a jogada." });
    }
    if (!slot.reserveTakenOver) recordChampionshipEntry(g, u.id, now);
    // Checa o tempo ANTES da jogada: se esgotou, o jogador perde.
    if (t.control.kind !== "none" && hasFlagged(t, cur, now)) {
      applyFlag(g, cur, now);
      return res.status(409).json({ error: g.cancelledAt
        ? "Tempo esgotado. A partida foi cancelada porque só restariam bots reserva."
        : slot.reserveTakenOver
        ? "Tempo esgotado. O bot reserva assumiu a vaga."
        : "Tempo esgotado. O jogador da vez perdeu." });
    }
    playMove(g, {
      from: parsePosition(body.from),
      to: parsePosition(body.to),
      promotionKind: body.promotionKind === undefined ? undefined : parseKind(body.promotionKind),
      duckTo: body.duckTo === undefined ? undefined : parsePosition(body.duckTo),
    }, now);
    res.json({ ...summary(g), board: board.snapshot() });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : "erro" });
  }
});

function playMove(g: GameRecord, move: BotMove, now: number): void {
  const { board, time } = g;
  const cur = board.currentPlayer;
  const { from, to } = move;
  const fromPiece = board.get(from);
  const checkBefore = new Set(playersInCheck(board));
  const outcome = board.move(from, to, move.promotionKind, move.duckTo);
  settleTime(time, cur, now, board.duckChess || board.teams ? g.eliminated : undefined);
  applyMoveTime(time, cur, now);
  board.setCurrentPlayer(nextActiveAfter(g, cur));
  g.drawProposal = null;
  const moved = board.get(to);
  applyMoveOutcome(g, cur, outcome.captured, checkBefore, {
    from, to,
    piece: moved?.kind ?? "pawn",
    promoted: fromPiece?.kind === "pawn" && moved && moved.kind !== "pawn" ? moved.kind : null,
    castling: outcome.castling,
    capturedAt: outcome.enPassant?.capturedAt,
    duck: outcome.duck,
  });
  touch(g);
}

app.post("/api/games/:id/reserve-bot", (req: Request, res: Response) => {
  const g = games.get(req.params.id);
  if (!g) return res.status(404).json({ error: "Partida não encontrada." });
  const u = findUserFromReq(req);
  if (!u) return res.status(401).json({ error: "Entre na sua conta." });
  if (!isGameAdmin(u, g)) return res.status(403).json({ error: "Apenas o criador configura o bot reserva." });
  if (g.status !== "pre") return res.status(409).json({ error: "A partida já iniciou." });
  if (g.championshipId) return res.status(409).json({ error: "Configure o reserva na tela do campeonato." });
  try {
    const body = req.body ?? {};
    const config = parseReserveBot(Object.hasOwn(body, "reserveBot") ? body.reserveBot :
      body.level === null ? null : { level: body.level });
    if (config?.level === "stockfish" && !gameSupportsStockfish(g)) {
      return res.status(400).json({ error: STOCKFISH_SETUP_ERROR });
    }
    g.reserveBot = config;
  } catch (err) {
    return res.status(400).json({ error: err instanceof Error ? err.message : "Configuração inválida." });
  }
  touch(g);
  res.json({ ...summary(g), board: g.board.snapshot() });
});

app.post("/api/games/:id/call-reserve", (req: Request, res: Response) => {
  const g = games.get(req.params.id);
  const championship = g?.championshipId ? championships.get(g.championshipId) : undefined;
  if (!g || !championship || g.championshipModel) {
    return res.status(404).json({ error: "Partida de campeonato não encontrada." });
  }
  const u = findUserFromReq(req);
  if (!u) return res.status(401).json({ error: "Entre na sua conta." });
  if (!canManageChampionship(u, championship.id)) {
    return res.status(403).json({ error: "Apenas a organização ou um administrador pode chamar o bot reserva." });
  }
  const slot = bodySlot(req);
  if (slot === null || !g.players[slot]) return res.status(400).json({ error: "Vaga inválida." });
  if (championship.cancelledAt || !canCallReserve(g, slot)) {
    return res.status(409).json({ error: "Esta vaga já foi preenchida ou ainda depende da rodada anterior." });
  }
  if (championshipWithoutPlayers(g, slot)) {
    return res.status(409).json({ error: "Chamar este reserva deixaria a partida sem jogadores. Cancele a partida." });
  }
  const previous = { player: { ...g.players[slot] }, time: structuredClone(g.time), invitations: g.invitations,
    historyLength: g.history.length, updatedAt: g.lastUpdatedAt };
  callReserveForVacancy(g, slot, Date.now());
  try {
    touch(g, previous.invitations.length !== g.invitations.length);
  } catch (error) {
    g.players[slot] = previous.player;
    g.time = previous.time;
    g.invitations = previous.invitations;
    g.history.length = previous.historyLength;
    g.lastUpdatedAt = previous.updatedAt;
    throw error;
  }
  res.json({ ...summary(g), board: g.board.snapshot() });
});

app.post("/api/games/:id/cancel-reserve-match", (req: Request, res: Response) => {
  const g = games.get(req.params.id);
  const championship = g?.championshipId ? championships.get(g.championshipId) : undefined;
  if (!g || !championship || g.championshipModel) {
    return res.status(404).json({ error: "Partida de campeonato não encontrada." });
  }
  const u = findUserFromReq(req);
  if (!u) return res.status(401).json({ error: "Entre na sua conta." });
  if (!canManageChampionship(u, championship.id)) {
    return res.status(403).json({ error: "Apenas a organização ou um administrador pode cancelar a partida." });
  }
  if (!g.cancelledAt) {
    const slot = bodySlot(req);
    if (slot === null || !canCallReserve(g, slot) || !championshipWithoutPlayers(g, slot)) {
      return res.status(409).json({ error: "A partida já mudou. Confira as vagas antes de cancelar." });
    }
    cancelChampionshipMatch(g, Date.now());
  }
  res.json({ ...summary(g), board: g.board.snapshot() });
});

app.post("/api/championships/:id/reserve-bot", (req: Request, res: Response) => {
  const championship = championships.get(req.params.id);
  if (!championship) return res.status(404).json({ error: "Campeonato não encontrado." });
  const u = findUserFromReq(req);
  if (!u) return res.status(401).json({ error: "Entre na sua conta." });
  if (!canManageChampionship(u, championship.id)) return res.status(403).json({ error: "Apenas a organização configura o bot reserva." });
  const matches = [...games.values()].filter(g => g.championshipId === championship.id);
  if (championship.cancelledAt || matches.some(g => g.status !== "pre")) {
    return res.status(409).json({ error: "A configuração fica fixa após o começo ou cancelamento do campeonato." });
  }
  let config;
  try {
    config = parseReserveBot(req.body?.reserveBot);
  } catch (err) {
    return res.status(400).json({ error: err instanceof Error ? err.message : "Configuração inválida." });
  }
  if (config?.level === "stockfish" && !championshipSupportsStockfish(championship, matches)) {
    return res.status(400).json({ error: "Stockfish exige um modelo clássico e partidas compatíveis em todo o campeonato." });
  }
  const previous = championship.reserveBot;
  championship.reserveBot = config;
  for (const g of matches) g.reserveBot = config;
  try {
    persist();
  } catch (err) {
    championship.reserveBot = previous;
    for (const g of matches) g.reserveBot = previous;
    throw err;
  }
  notify({ type: "games", refreshOpenGame: true });
  const { fixtureBatches: _fixtureBatches, ...publicChampionship } = championship;
  res.json(publicChampionship);
});

app.patch("/api/championships/:id/no-show", (req: Request, res: Response) => {
  const championship = championships.get(req.params.id);
  if (!championship) return res.status(404).json({ error: "Campeonato não encontrado." });
  const u = findUserFromReq(req);
  if (!u) return res.status(401).json({ error: "Entre na sua conta." });
  if (!canManageChampionship(u, championship.id)) return res.status(403).json({ error: "Apenas a organização configura a tolerância para entrar." });
  if (championship.cancelledAt) return res.status(409).json({ error: "Campeonato cancelado." });
  const minutes = req.body?.minutes;
  if (minutes !== "auto" && minutes !== null &&
      (!Number.isInteger(minutes) || minutes < 1 || minutes > MAX_NO_SHOW_MINUTES)) {
    return res.status(400).json({ error: "Escolha o prazo automático, desative ou informe de 1 minuto a 30 dias." });
  }
  const previous = championship.noShowMinutes;
  const stopped = minutes === null ? [...games.values()]
    .filter(g => g.championshipId === championship.id && waitsForEntry(g))
    .map(g => ({ time: g.time, updatedAt: g.time.updatedAt })) : [];
  for (const { time } of stopped) time.updatedAt = Date.now();
  championship.noShowMinutes = minutes === "auto" ? undefined : minutes;
  try {
    persist();
  } catch (error) {
    championship.noShowMinutes = previous;
    for (const { time, updatedAt } of stopped) time.updatedAt = updatedAt;
    throw error;
  }
  notify({ type: "games", refreshOpenGame: true });
  res.sendStatus(204);
});

// Configuração do tabuleiro: apenas o criador, antes do início.
app.post("/api/games/:id/place", (req: Request, res: Response) => {
  const g = games.get(req.params.id);
  if (!g) return res.status(404).json({ error: "jogo nao encontrado" });
  const u = findUserFromReq(req);
  if (!u) return res.status(401).json({ error: "usuario nao autenticado" });
  if (!isGameAdmin(u, g)) {
    return res
      .status(403)
      .json({ error: "apenas o criador pode configurar o tabuleiro" });
  }
  if (g.status !== "pre") {
    return res
      .status(403)
      .json({ error: "tabuleiro travado: jogo ja iniciado" });
  }
  const body = req.body ?? {};
  try {
    const board = g.board;
    const pos = parsePosition(body.position);
    if (pos.length !== board.d) {
      throw new Error(`position deve ter ${board.d} coordenadas`);
    }
    if (body.kind === undefined) {
      board.take(pos);
    } else {
      const kind = parseKind(body.kind);
      board.place(pos, {
        kind,
        player: parsePiecePlayer(body.player, kind),
      });
    }
    touch(g);
    res.json({ ...summary(g), board: board.snapshot() });
  } catch (err) {
    res
      .status(400)
      .json({ error: err instanceof Error ? err.message : "erro" });
  }
});

// Exclusão: apenas o criador, e só em jogos que não iniciaram ou já terminaram.
app.delete("/api/games/:id", (req: Request, res: Response) => {
  const g = games.get(req.params.id);
  if (!g) return res.status(404).json({ error: "jogo nao encontrado" });
  const u = findUserFromReq(req);
  if (!u) return res.status(401).json({ error: "usuario nao autenticado" });
  if (!isGameAdmin(u, g)) {
    return res
      .status(403)
      .json({ error: "apenas o criador pode excluir o jogo" });
  }
  if (g.status === "active") {
    return res.status(409).json({
      error: "só é possível excluir jogos que não iniciaram ou que já terminaram",
    });
  }
  if (g.championshipId && g.status === "finished") {
    return res.status(409).json({ error: "O resultado desta partida faz parte da classificação do campeonato." });
  }
  removeGames(new Set([g.id]));
  res.status(204).json({ ok: true });
});

// Renomear: apenas o criador (em qualquer fase).
app.patch("/api/games/:id", (req: Request, res: Response) => {
  const g = games.get(req.params.id);
  if (!g) return res.status(404).json({ error: "jogo nao encontrado" });
  const u = findUserFromReq(req);
  if (!u) return res.status(401).json({ error: "usuario nao autenticado" });
  if (!isGameAdmin(u, g)) {
    return res.status(403).json({ error: "apenas o criador pode renomear" });
  }
  const name = typeof req.body?.name === "string" ? req.body.name.trim() : "";
  if (!name || name.length > 50) {
    return res.status(400).json({ error: "nome deve ter entre 1 e 50 caracteres" });
  }
  g.name = name;
  touch(g);
  res.json({ ...summary(g), board: g.board.snapshot() });
});

// ---------- Chat do jogo ----------
// Jogadores E expectadores falam; qualquer jogador (ou o criador) pode banir
// ou desbanir um ESPECTADOR do chat. Persistido por jogo (cap 200 msgs);
// o client atualiza via GET a cada 5s, junto do jogo.

/** Resposta dos endpoints de chat (o client reatribui o estado local). */
function chatResponse(g: GameRecord) {
  return { chat: g.chat, chatBans: g.chatBans };
}

/** Quem modera o chat: criador/admin do jogo ou jogador inscrito. */
function canModerateChat(u: UserRecord, g: GameRecord): boolean {
  return isGameAdmin(u, g) || isRegisteredPlayer(u, g);
}

app.get("/api/games/:id/chat", (req: Request, res: Response) => {
  // Leitura pública (expectadores também leem o chat).
  const g = games.get(req.params.id);
  if (!g) return res.status(404).json({ error: "jogo nao encontrado" });
  res.json(chatResponse(g));
});

app.post("/api/games/:id/chat", (req: Request, res: Response) => {
  const g = games.get(req.params.id);
  if (!g) return res.status(404).json({ error: "jogo nao encontrado" });
  const u = findUserFromReq(req);
  if (!u) return res.status(401).json({ error: "usuario nao autenticado" });
  let text: string;
  try {
    const raw = req.body?.text;
    if (typeof raw !== "string") throw new Error("text deve ser uma string");
    text = raw.trim();
    if (text.length < 1 || text.length > 500) {
      throw new Error("text deve ter entre 1 e 500 caracteres");
    }
  } catch (err) {
    return res.status(400).json({ error: err instanceof Error ? err.message : "erro" });
  }
  // Ban vale só para expectadores: jogador inscrito (mesmo que tenha sido
  // banido antes de se inscrever) volta a falar normalmente.
  if (!isRegisteredPlayer(u, g) && g.chatBans.includes(u.id)) {
    return res
      .status(403)
      .json({ error: "você está banido do chat deste jogo (qualquer jogador pode desbanir)" });
  }
  const msg: ChatMessage = {
    id: crypto.randomUUID(),
    userId: u.id,
    name: u.name,
    text,
    at: new Date().toISOString(),
  };
  g.chat.push(msg);
  if (g.chat.length > CHAT_MAX_MESSAGES) {
    g.chat.splice(0, g.chat.length - CHAT_MAX_MESSAGES);
  }
  // Sem `touch`: atividade de chat não altera o progresso do jogo
  // (lastUpdatedAt segue só jogadas/estrutura — não limpa seleção no client).
  persist();
  notify({ type: "chat", id: g.id });
  res.status(201).json(chatResponse(g));
});

// Banir expectador do chat: { userId }. Só criador/jogador; só expectadores.
app.post("/api/games/:id/chat/ban", (req: Request, res: Response) => {
  const g = games.get(req.params.id);
  if (!g) return res.status(404).json({ error: "jogo nao encontrado" });
  const u = findUserFromReq(req);
  if (!u) return res.status(401).json({ error: "usuario nao autenticado" });
  if (!canModerateChat(u, g)) {
    return res
      .status(403)
      .json({ error: "apenas o criador ou jogadores inscritos podem banir do chat" });
  }
  const userId = typeof req.body?.userId === "string" ? req.body.userId : "";
  const target = users.get(userId);
  if (!target) return res.status(404).json({ error: "usuario nao encontrado" });
  if (isRegisteredPlayer(target, g)) {
    return res
      .status(400)
      .json({ error: "só expectadores podem ser banidos do chat" });
  }
  if (!g.chatBans.includes(userId)) g.chatBans.push(userId);
  persist();
  notify({ type: "chat", id: g.id });
  res.json(chatResponse(g));
});

// Desbanir expectador do chat: mesmo que banir (criador/jogador inscrito).
app.delete("/api/games/:id/chat/ban/:userId", (req: Request, res: Response) => {
  const g = games.get(req.params.id);
  if (!g) return res.status(404).json({ error: "jogo nao encontrado" });
  const u = findUserFromReq(req);
  if (!u) return res.status(401).json({ error: "usuario nao autenticado" });
  if (!canModerateChat(u, g)) {
    return res
      .status(403)
      .json({ error: "apenas o criador ou jogadores inscritos podem desbanir do chat" });
  }
  const userId = req.params.userId;
  if (!g.chatBans.includes(userId)) {
    return res.status(404).json({ error: "usuario nao está banido do chat" });
  }
  g.chatBans = g.chatBans.filter((x) => x !== userId);
  persist();
  notify({ type: "chat", id: g.id });
  res.json(chatResponse(g));
});

// ---------- Templates de tabuleiro ----------

/** Resumo público de um template (com nome do criador). */
function publicTemplate(t: TemplateRecord) {
  return {
    id: t.id,
    name: t.name,
    d: t.d,
    sizes: t.sizes ? [...t.sizes] : null,
    numPlayers: t.numPlayers,
    preset: t.preset,
    pieces: t.pieces.map((p) => ({
      position: [...p.position],
      kind: p.kind,
      player: p.player,
    })),
    promotions: t.promotions
      ? t.promotions.map((p) => (p ? { axis: p.axis, value: p.value } : null))
      : null,
    playerColors: t.playerColors ? [...t.playerColors] : null,
    teams: t.teams ? [...t.teams] : undefined,
    creatorId: t.creatorId,
    creatorName: t.formerCreatorName ?? playerName(t.creatorId),
    createdAt: t.createdAt,
  };
}

/**
 * Valida o body de criação de template.
 * `d`/`sizes` são opcionais (ambos ou nenhum); `numPlayers`, `pieces`,
 * `promotions` e `playerColors` opcionais (`null`/ausente = não armazenar).
 */
function parseTemplateBody(
  body: unknown
): Omit<TemplateRecord, "id" | "creatorId" | "createdAt"> {
  const b = (body ?? {}) as Record<string, unknown>;
  const name = typeof b.name === "string" ? b.name.trim() : "";
  if (!name || name.length > 50) {
    throw new Error("nome deve ter entre 1 e 50 caracteres");
  }

  let d: number | null = null;
  let sizes: number[] | null = null;
  if (b.d !== undefined || b.sizes !== undefined) {
    if (
      typeof b.d !== "number" ||
      !Number.isInteger(b.d) ||
      b.d < 2 ||
      b.d > 4
    ) {
      throw new Error("d deve ser inteiro entre 2 e 4 (usado com sizes)");
    }
    if (
      !Array.isArray(b.sizes) ||
      b.sizes.length !== b.d ||
      b.sizes.some((s) => typeof s !== "number" || !Number.isInteger(s) || s < 2)
    ) {
      throw new Error(`sizes deve ser array de ${b.d} inteiros >= 2 (usado com d)`);
    }
    d = b.d;
    sizes = b.sizes as number[];
  }

  let numPlayers: number | null = null;
  if (b.numPlayers !== undefined) {
    if (
      typeof b.numPlayers !== "number" ||
      !Number.isInteger(b.numPlayers) ||
      b.numPlayers < 2 ||
      b.numPlayers > MAX_PLAYERS
    ) {
      throw new Error("numPlayers deve ser inteiro entre 2 e 24");
    }
    numPlayers = b.numPlayers;
  }

  let promotions: (PromotionPlane | null)[] | null = null;
  if (b.promotions !== undefined && b.promotions !== null) {
    if (!Array.isArray(b.promotions)) {
      throw new Error("promotions deve ser um array");
    }
    promotions = (b.promotions as unknown[]).map((r) =>
      d !== null && sizes !== null
        ? parsePromotion(r, d, sizes)
        : parsePromotionLoose(r)
    );
    if (numPlayers !== null && promotions.length !== numPlayers) {
      throw new Error(`promotions deve ter ${numPlayers} elementos`);
    }
  }

  let playerColors: (string | null)[] | null = null;
  if (b.playerColors !== undefined && b.playerColors !== null) {
    if (!Array.isArray(b.playerColors)) {
      throw new Error("playerColors deve ser um array");
    }
    for (const v of b.playerColors as unknown[]) {
      if (v !== null && (typeof v !== "string" || !/^#[0-9a-fA-F]{3,8}$/.test(v))) {
        throw new Error("playerColors: cada elemento é null ou #rrggbb");
      }
    }
    if (numPlayers !== null && (b.playerColors as unknown[]).length !== numPlayers) {
      throw new Error(`playerColors deve ter ${numPlayers} elementos`);
    }
    playerColors = (b.playerColors as unknown[]).map((v) =>
      v === null ? null : (v as string)
    );
  }

  if (b.pieces !== undefined && !Array.isArray(b.pieces)) {
    throw new Error("pieces deve ser um array");
  }
  const seen = new Set<string>();
  const pieces: TemplatePiece[] = (b.pieces ?? []).map((raw) => {
    if (typeof raw !== "object" || raw === null) {
      throw new Error("pieces: elemento inválido");
    }
    const p = raw as Record<string, unknown>;
    const pos = p.position;
    if (
      !Array.isArray(pos) ||
      pos.length < 2 ||
      pos.length > 4 ||
      pos.some((v) => typeof v !== "number" || !Number.isInteger(v) || v < 0)
    ) {
      throw new Error("position deve ser array de 2 a 4 inteiros >= 0");
    }
    if (d !== null && sizes !== null) {
      if (pos.length !== d) {
        throw new Error(`position deve ter ${d} coordenadas (template com d=${d})`);
      }
      for (let i = 0; i < pos.length; i++) {
        if (pos[i]! >= sizes[i]!) {
          throw new Error(`position ${pos.join(",")} fora do tabuleiro`);
        }
      }
    }
    const kind = parseKind(p.kind);
    if (kind === "duck") throw new Error("O pato entra durante a partida.");
    const player = parsePiecePlayer(p.player, kind);
    if (numPlayers !== null && player !== NO_PLAYER && player >= numPlayers) {
      throw new Error(`player ${player} fora de [0, ${numPlayers - 1}]`);
    }
    const key = (pos as number[]).join("_");
    if (seen.has(key)) {
      throw new Error(`position ${(pos as number[]).join(",")} repetida`);
    }
    seen.add(key);
    return { position: pos as number[], kind, player };
  });

  let teams: number[] | undefined;
  if (b.teams !== undefined && b.teams !== null) {
    if (numPlayers === null) throw new Error("Indique o número de jogadores para definir os times.");
    const assigned = normalizeTeams(b.teams, numPlayers);
    if (assigned) teams = [...assigned];
  }
  return { name, d, sizes, numPlayers, promotions, playerColors, pieces, teams };
}

// Lista pública: todos veem os templates globais (como a lista de jogos).
app.get("/api/templates", (_req: Request, res: Response) => {
  res.json([...templates.values()].map(publicTemplate));
});

// Criação: qualquer usuário autenticado.
app.post("/api/templates", (req: Request, res: Response) => {
  const u = findUserFromReq(req);
  if (!u) return res.status(401).json({ error: "usuario nao autenticado" });
  try {
    const data = parseTemplateBody(req.body);
    const t: TemplateRecord = {
      id: crypto.randomUUID(),
      ...data,
      creatorId: u.id,
      createdAt: new Date().toISOString(),
    };
    templates.set(t.id, t);
    persist();
    notify({ type: "templates" });
    res.status(201).json(publicTemplate(t));
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : "erro" });
  }
});

// Exclusão: criador do modelo ou administrador.
app.delete("/api/templates/:id", (req: Request, res: Response) => {
  const t = templates.get(req.params.id);
  if (!t) return res.status(404).json({ error: "modelo não encontrado" });
  const u = findUserFromReq(req);
  if (!u) return res.status(401).json({ error: "usuario nao autenticado" });
  if (u.id !== t.creatorId && !isAdmin(u)) {
    return res
      .status(403)
      .json({ error: "apenas o criador ou o administrador pode excluir o modelo" });
  }
  saveState([...users.values()], [...games.values()],
    [...templates.values()].filter(template => template.id !== t.id), [...transfers.values()]);
  templates.delete(t.id);
  notify({ type: "templates" });
  res.status(204).json({ ok: true });
});

function bodySlot(req: Request): number | null {
  const slot = (req.body ?? {}).slot;
  if (
    typeof slot === "number" &&
    Number.isInteger(slot) &&
    slot >= 0
  ) {
    return slot;
  }
  return null;
}

const PORT = Number(process.env.PORT ?? "4643");

/**
 * Em produção (`XADREZ_SERVE_WEB=1`) serve o build estático de web/dist no
 * mesmo processo (express.static + fallback SPA). Rota /api não é afetada
 * (o fallback passa adiante; rota desconhecida → 404 padrão do Express).
 * Em dev o front vem do Vite, então o flag fica desligado por padrão.
 */
function mountWebDist(): void {
  if (process.env.XADREZ_SERVE_WEB !== "1") return;
  const webDist =
    process.env.WEB_DIST ??
    path.resolve(
      path.dirname(fileURLToPath(import.meta.url)),
      "..",
      "..",
      "web",
      "dist",
    );
  if (!fs.existsSync(webDist)) {
    console.warn(
      `XADREZ_SERVE_WEB=1 mas ${webDist} não existe — rodando só a API (rode "npm run build")`,
    );
    return;
  }
  app.use(express.static(webDist));
  app.get("*", (req, res, next) => {
    if (req.path.startsWith("/api/")) next();
    else res.sendFile(path.join(webDist, "index.html"));
  });
}

// Carrega o estado do disco antes de aceitar requisições (persistência).
async function main(): Promise<void> {
  await initStorage();
  const { users: usersLoaded, games: gamesLoaded, templates: templatesLoaded, transfers: transfersLoaded } =
    await loadState(ensureAdmin);
  for (const u of usersLoaded) users.set(u.id, u);
  for (const g of gamesLoaded) games.set(g.id, g);
  for (const t of templatesLoaded) templates.set(t.id, t);
  for (const offer of transfersLoaded) {
    if (users.has(offer.fromId) && users.has(offer.toId) && offer.fromId !== offer.toId) {
      transfers.set(offer.id, offer);
    }
  }
  for (const g of games.values()) {
    applyNoShow(g, Date.now());
    if (championshipWithoutPlayers(g)) cancelChampionshipMatch(g, Date.now());
  }
  sweepExpiredGames();
  setInterval(sweepExpiredGames, 60_000).unref();
  startClockTick();
  mountWebDist();
  const server = app.listen(PORT, () => {
    console.log(
      `xadrez API em http://localhost:${PORT}/api — ${usersLoaded.length} usuário(s), ${gamesLoaded.length} jogo(s) e ${templatesLoaded.length} template(s) carregados`
    );
  });
  // WebSocket — compartilhado pelo MESMO servidor HTTP (/api/ws).
  attachWs(server, botDispatcher);
  setInterval(() => botDispatcher.tick(), 1000).unref();
}

void main();
