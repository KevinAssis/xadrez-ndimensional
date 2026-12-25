import { readReserveBot } from "./reserve-bot";
import { hasDeepSearch, isBotStyle, isBotLevel, isBotBudget, isStrategistNodeLimit } from "../../core/src/bots";
import { COMPACT_4D_ID, makeTemplateCatalog, TEMPLATE_CATALOG_VERSION } from "./template-catalog";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Board } from "../../core/src/board";
import {
  type HistoryRemoval,
  type PieceKind,
  type TimeControl,
  type TimeState,
} from "../../core/src/types";
import { PIECE_KINDS } from "../../core/src/types";
import { normalizeRules } from "../../core/src/rules";
import { computeInertPlayers } from "../../core/src/engine";
import { isDailyClockPause } from "../../core/src/time";
import {
  CHAT_MAX_MESSAGES,
  isPlayerOutlineColor,
  isRetentionHours,
  type Championship,
  type ChatMessage,
  type GamePlayer,
  type GameRecord,
  type GameRetention,
  type HistoryEntry,
  type Invitation,
  type ScoreLogEntry,
  type SerializedGameRecord,
  type TemplateRecord,
  type TransferOffer,
  type UserRecord,
} from "./types";

/** Dir dos JSONs — `XADREZ_DATA_DIR` sobrescreve (útil no deploy). */
export const DATA_DIR =
  process.env.XADREZ_DATA_DIR ??
  path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "data");
export const STORAGE_DIR = DATA_DIR;

const USERS_FILE = path.join(DATA_DIR, "users.json");
const GAMES_FILE = path.join(DATA_DIR, "games.json");
const TEMPLATES_FILE = path.join(DATA_DIR, "templates.json");
const STATE_FILE = path.join(DATA_DIR, "state.json");

interface StoredState {
  users: UserRecord[];
  games: SerializedGameRecord[];
  templates: TemplateRecord[];
  transfers: TransferOffer[];
  championships?: Championship[];
  templateCatalogVersion?: number;
  gameRetention?: GameRetention;
}

export const championships = new Map<string, Championship>();

let templateCatalogVersion: number | undefined;
let gameRetention: GameRetention = { unstartedHours: null, finishedHours: null };

export function getGameRetention(): GameRetention {
  return gameRetention;
}

/** Cria a pasta de dados se não existir. */
export async function initStorage(): Promise<void> {
  fs.mkdirSync(STORAGE_DIR, { recursive: true });
}

/** Carrega usuários, jogos e templates do disco e reconstrói os `Board`. */
export async function loadState(
  ensureAdmin: (users: UserRecord[]) => { admin: UserRecord; changed: boolean },
): Promise<{
  users: UserRecord[];
  games: GameRecord[];
  templates: TemplateRecord[];
  transfers: TransferOffer[];
}> {
  const stored = await loadStoredState();
  const { admin, changed } = ensureAdmin(stored.users);
  const catalog = makeTemplateCatalog(admin.id, new Date().toISOString());
  const installedIds = new Set(stored.templates.map(item => item.id));
  const official = new Map(catalog.map(item => [item.id, item]));
  const previousVersion = stored.templateCatalogVersion ?? 0;
  const migrate = previousVersion < TEMPLATE_CATALOG_VERSION;
  // Cada modelo só é instalado na versão em que entrou no catálogo.
  // Um ID ausente em uma versão posterior pode ter sido excluído pelo admin.
  const missing = catalog.filter(item => {
    const introduced = item.preset || item.id === COMPACT_4D_ID ? 3 : 1;
    return previousVersion < introduced && !installedIds.has(item.id);
  });
  if (migrate) {
    stored.templates = stored.templates.map(item => {
      const updated = official.get(item.id);
      if (!updated) return item;
      if (previousVersion < 3 && (
        /^modelo-padrao-2d-(cruz|oito-setores)-/.test(item.id) ||
        /^modelo-padrao-(3d-faces-[346]|4d-faces-[3468])$/.test(item.id)
      )) {
        return { ...item, sizes: updated.sizes, promotions: updated.promotions, pieces: updated.pieces };
      }
      if (previousVersion < 2 && (updated.d === 3 || updated.d === 4)) {
        return { ...item, pieces: updated.pieces };
      }
      return item;
    });
    stored.templateCatalogVersion = TEMPLATE_CATALOG_VERSION;
  }
  if (missing.length) stored.templates = [...missing, ...stored.templates];
  if (migrate || changed || missing.length) writeJsonFile(STATE_FILE, stored);
  templateCatalogVersion = stored.templateCatalogVersion;
  const unstartedHours = stored.gameRetention?.unstartedHours;
  const finishedHours = stored.gameRetention?.finishedHours;
  gameRetention = {
    unstartedHours: isRetentionHours(unstartedHours) ? unstartedHours : null,
    finishedHours: isRetentionHours(finishedHours) ? finishedHours : null,
  };
  const { users, games: gamesRaw, templates, transfers } = stored;
  championships.clear();
  for (const entry of stored.championships ?? []) {
    championships.set(entry.id, {
      ...entry,
      scoring: entry.scoring === "result" ? "result" : "gamePoints",
      reserveBot: entry.reserveBot === undefined ? undefined : readReserveBot(entry.reserveBot),
    });
  }
  const games: GameRecord[] = [];
  for (const r of gamesRaw) {
    try {
      const n = r.board.numPlayers;
      const rec: GameRecord = {
        ...r,
        board: Board.fromSnapshot(r.board),
        reserveBot: r.reserveBot === undefined
          ? readReserveBot({ level: r.players.find(p => isBotLevel(p.reserveBotLevel))?.reserveBotLevel })
          : readReserveBot(r.reserveBot),
        playerOutlineColors: Array.from({ length: n }, (_, slot) => {
          const color = r.playerOutlineColors?.[slot];
          return isPlayerOutlineColor(color) ? color : null;
        }),
        // Salvas antigas podem não ter guestName/result/drawProposal/time/rules → normaliza.
        players: r.players.map((p) => ({
          id: p.id,
          enteredAt: typeof p.enteredAt === "string" && Number.isFinite(Date.parse(p.enteredAt)) ? p.enteredAt : undefined,
          reserveTakenOver: p.reserveTakenOver === true,
          reserveCalled: (p.reserveTakenOver === true && p.reserveCalled === true) || undefined,
          mergedAccount: p.mergedAccount === true || undefined,
          userId: p.userId ?? null,
          guestName: p.botLevel === "estrategista" && p.guestName === "Bot Estrategista"
            ? "Bot" : p.guestName ?? null,
          botLevel: p.userId && p.guestName && isBotLevel(p.botLevel) ? p.botLevel : undefined,
          botStyle: p.userId && p.guestName && hasDeepSearch(p.botLevel) && isBotStyle(p.botStyle)
            ? p.botStyle : undefined,
          botThinkMs: p.userId && p.guestName && isBotLevel(p.botLevel) && isBotBudget(p.botThinkMs)
            ? p.botThinkMs : undefined,
          botNodeLimit: p.userId && p.guestName && hasDeepSearch(p.botLevel) && isStrategistNodeLimit(p.botNodeLimit)
            ? p.botNodeLimit : undefined,
        })),
        result: r.result ?? null,
        drawProposal: r.drawProposal ?? null,
        time: normalizeTimeState(r.time, n),
        rules: normalizeRules(r.rules, r.board.d),
        scores: normalizeScoreArray(r.scores, n),
        eliminated: normalizeEliminated(r.eliminated, n),
        scoreLog: normalizeScoreLog(r.scoreLog),
        history: normalizeHistory(r.history, r.board.d),
        chat: normalizeChat(r.chat),
        chatBans: normalizeChatBans(r.chatBans),
        invitations: normalizeInvitations(r.invitations, r.players, users),
        lastMover:
          typeof r.lastMover === "number" && r.lastMover >= 0 && r.lastMover < n
            ? r.lastMover
            : null,
      };
      if (rec.championshipId && !rec.championshipModel && rec.status !== "finished") {
        // Em jogos antigos, lances e convites aceitos são evidência de entrada.
        const entered = new Set(rec.players.filter(p => p.userId && (p.enteredAt ||
          rec.time.movesMade[p.id] > 0 ||
          (rec.fixture && !p.reserveCalled && p.userId !== rec.creatorId))).map(p => p.userId));
        for (const p of rec.players) {
          if (p.userId && entered.has(p.userId)) p.enteredAt ??= rec.startedAt ?? rec.createdAt;
        }
      }
      if (rec.players.some(p => p.reserveTakenOver)) {
        rec.time.reservePaused = rec.players.map(p => p.reserveTakenOver === true);
      }
      // Jogo ativo ao recarregar: o relógio "retoma" (o tempo fora do ar não conta).
      if (rec.status === "active") rec.time.updatedAt = Date.now();
      // Inertes sempre recalculados (flag+eliminação; salvas antigas sem o campo).
      rec.board.setInertPlayers(computeInertPlayers(rec));
      games.push(rec);
    } catch (e) {
      // Jogo com estado inválido (ex.: peão sobre o plano de promoção).
      // Pula o jogo em vez de derrubar todo o servidor.
      const id = (r && r.id) ? r.id : "desconhecido";
      console.warn(
        `Avisando: ignorando jogo inválido ${id}:` +
        " (" + (e instanceof Error ? e.message : String(e)) + ")"
      );
    }
  }
  const configured = new Map<string, GameRecord>();
  for (const game of games) {
    if (!game.championshipId || !game.reserveBot) continue;
    const previous = configured.get(game.championshipId);
    if (!previous || (game.championshipModel && !previous.championshipModel)) {
      configured.set(game.championshipId, game);
    }
  }
  for (const championship of championships.values()) {
    if (championship.reserveBot === undefined) {
      championship.reserveBot = configured.get(championship.id)?.reserveBot ?? null;
    }
  }
  for (const game of games) {
    if (game.championshipId && championships.has(game.championshipId)) {
      game.reserveBot = championships.get(game.championshipId)!.reserveBot ?? null;
    }
  }
  return { users, games, templates, transfers };
}

async function loadStoredState(): Promise<StoredState> {
  const state = await loadJsonFile(STATE_FILE);
  if (state === undefined) {
    const [users, games, templates] = await Promise.all([
      loadJsonArray<UserRecord>(USERS_FILE),
      loadJsonArray<SerializedGameRecord>(GAMES_FILE),
      loadJsonArray<TemplateRecord>(TEMPLATES_FILE),
    ]);
    return { users, games, templates, transfers: [] };
  }
  const data = state as Partial<StoredState> | null;
  if (!Array.isArray(data?.users) || !Array.isArray(data.games) ||
      !Array.isArray(data.templates) || !Array.isArray(data.transfers)) {
    throw new Error(`arquivo de dados inválido: ${STATE_FILE}`);
  }
  return data as StoredState;
}

/** Um único rename efetiva a transferência em todas as coleções. */
export function saveState(
  users: UserRecord[],
  games: GameRecord[],
  templates: TemplateRecord[],
  transfers: TransferOffer[],
  retention = gameRetention,
  championshipSnapshot = [...championships.values()],
): void {
  writeJsonFile(STATE_FILE, {
    users, games: games.map(toSerialized), templates, transfers, templateCatalogVersion, gameRetention: retention,
    championships: championshipSnapshot,
  });
  gameRetention = retention;
}

function toSerialized(g: GameRecord): SerializedGameRecord {
  return {
    id: g.id,
    name: g.name,
    status: g.status,
    board: g.board.snapshot(),
    championshipId: g.championshipId,
    scheduledAt: g.scheduledAt,
    championshipModel: g.championshipModel,
    cancelledAt: g.cancelledAt,
    cancelReason: g.cancelReason,
    fixture: g.fixture,
    reserveBot: g.reserveBot ?? null,
    time: g.time,
    creatorId: g.creatorId,
    players: g.players,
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
    chat: g.chat,
    chatBans: g.chatBans,
    invitations: g.invitations,
    createdAt: g.createdAt,
    startedAt: g.startedAt,
    finishedAt: g.finishedAt,
    lastUpdatedAt: g.lastUpdatedAt,
  };
}

/** Array de pontos: ausente/inválido → zeros com o tamanho certo. */
function normalizeScoreArray(raw: unknown, n: number): number[] {
  const out = Array.from({ length: n }, () => 0);
  if (Array.isArray(raw)) {
    for (let i = 0; i < n; i++) {
      const v = raw[i];
      out[i] = typeof v === "number" && Number.isFinite(v) ? v : 0;
    }
  }
  return out;
}

/** Eliminados: só índices válidos, sem repetição. */
function normalizeEliminated(raw: unknown, n: number): number[] {
  if (!Array.isArray(raw)) return [];
  const out: number[] = [];
  for (const v of raw) {
    if (
      typeof v === "number" &&
      Number.isInteger(v) &&
      v >= 0 &&
      v < n &&
      !out.includes(v)
    ) {
      out.push(v);
    }
  }
  return out;
}

/** Log de pontos: só entradas válidas, cap 50. */
function normalizeScoreLog(raw: unknown): ScoreLogEntry[] {
  if (!Array.isArray(raw)) return [];
  const out: ScoreLogEntry[] = [];
  for (const e of raw) {
    if (
      e &&
      typeof e === "object" &&
      typeof (e as ScoreLogEntry).player === "number" &&
      typeof (e as ScoreLogEntry).delta === "number" &&
      typeof (e as ScoreLogEntry).reason === "string" &&
      typeof (e as ScoreLogEntry).at === "string"
    ) {
      out.push(e as ScoreLogEntry);
    }
  }
  return out.slice(0, 50);
}

/**
 * Histórico: salvas antigas não têm o campo (→ vazio); entradas malformadas
 * são descartadas (o jogo continua sem elas).
 */
function normalizeHistory(raw: unknown, dimensions: number): HistoryEntry[] {
  if (!Array.isArray(raw)) return [];
  const isKind = (v: unknown): v is PieceKind =>
    PIECE_KINDS.includes(v as PieceKind);
  const isPosition = (v: unknown): v is number[] =>
    Array.isArray(v) && v.length === dimensions && v.every(Number.isInteger);
  const normalizeRemoved = (value: unknown): HistoryRemoval[] =>
    Array.isArray(value) ? value.flatMap((entry: unknown) => {
      const p = entry as Record<string, unknown> | null;
      return p && isPosition(p.position) && isKind(p.kind) && typeof p.player === "number" &&
        Number.isInteger(p.player) && p.player >= 0
        ? [{ position: p.position, kind: p.kind, player: p.player }]
        : [];
    }) : [];
  const out: HistoryEntry[] = [];
  for (const e of raw) {
    if (!e || typeof e !== "object") continue;
    const o = e as Record<string, unknown>;
    if (o.type === "move") {
      if (
        !Array.isArray(o.from) ||
        !Array.isArray(o.to) ||
        typeof o.player !== "number" ||
        typeof o.at !== "string"
      )
        continue;
      const castling =
        o.castling && typeof o.castling === "object"
          ? (() => {
              const c = o.castling as Record<string, unknown>;
              if (
                Array.isArray(c.rookFrom) &&
                Array.isArray(c.rookTo) &&
                c.rookFrom.length === o.from.length &&
                c.rookTo.length === o.to.length
              ) {
                return {
                  rookFrom: c.rookFrom as number[],
                  rookTo: c.rookTo as number[],
                };
              }
              return undefined;
            })()
          : undefined;
      const capturedAt =
        Array.isArray(o.capturedAt) && o.capturedAt.length === o.from.length
          ? (o.capturedAt as number[])
          : undefined;
      const removedPieces = normalizeRemoved(o.removedPieces);
      const d = o.duck as Record<string, unknown> | null | undefined;
      const duck = d && isPosition(d.to) && (d.from === null || isPosition(d.from))
        ? { from: d.from, to: d.to }
        : undefined;
      out.push({
        type: "move",
        n: typeof o.n === "number" ? o.n : out.filter((h) => h.type === "move").length + 1,
        from: o.from as number[],
        to: o.to as number[],
        player: o.player,
        piece: isKind(o.piece) ? o.piece : "pawn",
        captured: o.captured === null || isKind(o.captured) ? o.captured : null,
        promoted: o.promoted === null || isKind(o.promoted) ? o.promoted : null,
        checks: Array.isArray(o.checks) ? (o.checks as number[]) : [],
        checkmate:
          typeof o.checkmate === "number" ? o.checkmate : null,
        points: typeof o.points === "number" ? o.points : 0,
        ...(castling ? { castling } : {}),
        ...(capturedAt ? { capturedAt } : {}),
        ...(Number.isInteger(o.capturedPlayer) ? { capturedPlayer: o.capturedPlayer as number } : {}),
        ...(removedPieces.length ? { removedPieces } : {}),
        ...(duck ? { duck } : {}),
        at: o.at,
      });
    } else if (typeof o.type === "string" && typeof o.at === "string") {
      if (o.type === "reserve") {
        if (typeof o.player === "number" && Number.isInteger(o.player) && o.player >= 0 &&
            typeof o.n === "number" && Number.isInteger(o.n) && o.n > 0) {
          out.push({ type: "reserve", player: o.player, n: o.n, at: o.at,
            reason: o.reason === "vacancy" || o.reason === "absence" ? o.reason : undefined });
        }
      } else if (o.type === "flag") {
        const removedPieces = normalizeRemoved(o.removedPieces);
        if (typeof o.by === "number" && Number.isInteger(o.by) && removedPieces.length) {
          out.push({ type: "flag", by: o.by, removedPieces, at: o.at });
        }
      } else if (o.type === "draw") {
        out.push({ type: "draw", at: o.at, ...(o.reason === "material" ? { reason: "material" as const } : {}) });
      } else if (o.type === "duck") {
        if (typeof o.winner !== "number" || (o.reason !== "capture" && o.reason !== "stalemate")) continue;
        out.push({ type: "duck", winner: o.winner, reason: o.reason, at: o.at });
      } else if (o.type === "score") {
        out.push({
          type: "score",
          winner: typeof o.winner === "number" ? o.winner : null,
          at: o.at,
        });
      } else if (o.type === "resign") {
        if (typeof o.by !== "number" && o.by !== null) continue;
        if (typeof o.winner !== "number") continue;
        out.push({ type: "resign", by: o.by, winner: o.winner, at: o.at });
      } else if (o.type === "timeout") {
        if (typeof o.by !== "number") continue;
        if (typeof o.winner !== "number") continue;
        out.push({ type: "timeout", by: o.by, winner: o.winner, at: o.at });
      } else if (o.type === "checkmate") {
        if (typeof o.winner !== "number") continue;
        out.push({
          type: "checkmate",
          winner: o.winner,
          mated: typeof o.mated === "number" ? o.mated : null,
          at: o.at,
        });
      }
    }
  }
  return out;
}

/** Chat: só entradas válidas (strings); cap das mais recentes. */
function normalizeChat(raw: unknown): ChatMessage[] {
  if (!Array.isArray(raw)) return [];
  const out: ChatMessage[] = [];
  for (const e of raw) {
    if (
      e &&
      typeof e === "object" &&
      typeof (e as ChatMessage).id === "string" &&
      typeof (e as ChatMessage).userId === "string" &&
      typeof (e as ChatMessage).name === "string" &&
      typeof (e as ChatMessage).text === "string" &&
      typeof (e as ChatMessage).at === "string"
    ) {
      out.push(e as ChatMessage);
    }
  }
  return out.slice(-CHAT_MAX_MESSAGES);
}

/** Bans de chat: só ids de usuário válidos, sem repetição. */
function normalizeChatBans(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const out: string[] = [];
  for (const v of raw) {
    if (typeof v === "string" && v !== "" && !out.includes(v)) out.push(v);
  }
  return out;
}

/** Convites: só entradas bem formadas, sem repetição por usuário, com slot
 * vazio e usuário existente (convites obsoletos são descartados). */
function normalizeInvitations(
  raw: unknown,
  players: GamePlayer[],
  users: UserRecord[]
): Invitation[] {
  if (!Array.isArray(raw)) return [];
  const knownUsers = new Set(users.map((u) => u.id));
  const seen = new Set<string>();
  const out: Invitation[] = [];
  for (const e of raw) {
    if (!e || typeof e !== "object") continue;
    const o = e as Record<string, unknown>;
    const userId = typeof o.userId === "string" ? o.userId : "";
    const slot = typeof o.slot === "number" ? o.slot : NaN;
    if (!userId || !Number.isInteger(slot) || slot < 0 || slot >= players.length)
      continue;
    const guestName = typeof o.guestName === "string" ? o.guestName.trim().slice(0, 50) || undefined : undefined;
    if (!knownUsers.has(userId) || (!guestName &&
        (seen.has(userId) || players.some(p => p.userId === userId && p.guestName === null)))) continue;
    const p = players[slot];
    if (!p || p.userId !== null || p.guestName !== null) continue;
    if (!guestName) seen.add(userId);
    out.push({
      guestName,
      id: typeof o.id === "string" && o.id ? o.id : `inv-${out.length}-${userId}`,
      userId,
      slot,
      invitedAt:
        typeof o.invitedAt === "string" ? o.invitedAt : new Date().toISOString(),
    });
  }
  return out;
}

/**
 * Migra o estado de tempo de uma salva antiga: ausente/inválido → `none`;
 * presente → completa os arrays com o nº de jogadores do snapshot.
 */
function normalizeTimeState(raw: unknown, numPlayers: number): TimeState {
  const none = (): TimeState => ({
    control: { kind: "none" },
    updatedAt: 0,
    remainingMs: Array.from({ length: numPlayers }, () => 0),
    movesMade: Array.from({ length: numPlayers }, () => 0),
    flagged: Array.from({ length: numPlayers }, () => false),
  });
  if (!raw || typeof raw !== "object") return none();
  const t = raw as Partial<TimeState>;
  const c = t.control;
  if (!c || typeof c !== "object") return none();
  const kind = (c as { kind?: string }).kind;
  if (kind === "none") return none();
  if (kind !== "hourglass" && kind !== "perMove" && kind !== "total") return none();
  if (typeof (c as { baseMs?: unknown }).baseMs !== "number") return none();
  const pad = <T,>(arr: readonly T[] | undefined, fill: T): T[] => {
    const out = Array.from({ length: numPlayers }, () => fill);
    if (Array.isArray(arr)) {
      for (let i = 0; i < numPlayers; i++) out[i] = arr[i] ?? fill;
    }
    return out;
  };
  const delayMs =
    kind === "perMove" || kind === "total"
      ? typeof (c as { delayMs?: unknown }).delayMs === "number"
        ? ((c as { delayMs: number }).delayMs)
        : 0
      : 0;
  const incrementMs =
    kind === "perMove" || kind === "total"
      ? typeof (c as { incrementMs?: unknown }).incrementMs === "number"
        ? ((c as { incrementMs: number }).incrementMs)
        : 0
      : 0;
  const pause = "dailyPause" in c && isDailyClockPause(c.dailyPause) ? { dailyPause: c.dailyPause } : {};
  const control: TimeControl =
    kind === "hourglass"
      ? { kind, baseMs: (c as { baseMs: number }).baseMs, ...pause }
      : { kind, baseMs: (c as { baseMs: number }).baseMs, delayMs, incrementMs, ...pause };
  return {
    control,
    updatedAt: typeof t.updatedAt === "number" ? t.updatedAt : 0,
    remainingMs: pad(t.remainingMs, 0),
    movesMade: pad(t.movesMade, 0),
    flagged: pad(t.flagged, false),
  };
}

async function loadJsonFile(file: string): Promise<unknown> {
  let raw: string;
  try {
    raw = await fs.promises.readFile(file, "utf8");
  } catch (e) {
    if (e instanceof Error && (e as NodeJS.ErrnoException).code === "ENOENT") {
      return undefined;
    }
    throw e;
  }
  try {
    return JSON.parse(raw) as unknown;
  } catch {
    throw new Error(`arquivo de dados inválido: ${file}`);
  }
}

async function loadJsonArray<T>(file: string): Promise<T[]> {
  const parsed = await loadJsonFile(file);
  if (parsed === undefined) return [];
  if (!Array.isArray(parsed)) {
    throw new Error(`arquivo de dados inválido: ${file}`);
  }
  return parsed;
}

function writeJsonFile(file: string, value: unknown): void {
  const content = `${JSON.stringify(value, null, 2)}\n`;
  const tmp = `${file}.tmp.${process.pid}.${Date.now()}`;
  try {
    fs.writeFileSync(tmp, content, { mode: 0o600 });
    fs.renameSync(tmp, file);
  } finally {
    fs.rmSync(tmp, { force: true });
  }
}
