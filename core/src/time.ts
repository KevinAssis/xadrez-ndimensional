/**
 * Relógio do jogo — funções puras sobre {@link TimeState}.
 *
 * Invariantes:
 * - Só o relógio do jogador DA VEZ anda; os demais ficam estáveis.
 * - `hourglass`: a soma dos tempos de todos os jogadores ativos é constante
 *   (o gasto de um vira acréscimo dos outros, dividido igualmente).
 * - `perMove`: o relógio de cada jogada é `base + jogadasFeitas×increment`;
 *   o atraso (`delayMs`) é uma janela grátis antes do relógio contar.
 * - `total`: o relógio conta para baixo (depois do atraso); ao concluir a
 *   jogada o jogador ganha `incrementMs`.
 * - Tempo zerado ⇒ o jogador é "flagged" (fora do jogo); com 1 ativo
 *   restante, ele vence (a decisão de terminar o jogo é do servidor).
 */
import type { DailyClockPause, TimeControl, TimeState } from "./types";

const MINUTE_MS = 60_000;
const DAY_MINUTES = 24 * 60;
const DAY_MS = DAY_MINUTES * MINUTE_MS;
const BRASILIA_OFFSET_MS = -180 * MINUTE_MS;

export function isDailyClockPause(value: unknown): value is DailyClockPause {
  if (!value || typeof value !== "object") return false;
  const { startMinute, endMinute } = value as Partial<DailyClockPause>;
  const validMinute = (minute: unknown): boolean =>
    typeof minute === "number" && Number.isInteger(minute) && minute >= 0 && minute < DAY_MINUTES;
  return validMinute(startMinute) && validMinute(endMinute) && startMinute !== endMinute;
}

function pauseDurationMs(pause: DailyClockPause): number {
  return ((pause.endMinute - pause.startMinute + DAY_MINUTES) % DAY_MINUTES) * MINUTE_MS;
}

function timeSincePauseOrigin(now: number, pause: DailyClockPause): number {
  return now + BRASILIA_OFFSET_MS - pause.startMinute * MINUTE_MS;
}

export function isClockPaused(control: TimeControl, now: number): boolean {
  if (control.kind === "none" || !control.dailyPause) return false;
  const elapsed = timeSincePauseOrigin(now, control.dailyPause);
  const withinDay = elapsed - Math.floor(elapsed / DAY_MS) * DAY_MS;
  return withinDay < pauseDurationMs(control.dailyPause);
}

function activeElapsedMs(from: number, to: number, pause?: DailyClockPause): number {
  if (to <= from) return 0;
  if (!pause) return to - from;
  const duration = pauseDurationMs(pause);
  // Cada dia a partir do início da pausa tem um trecho parado seguido do trecho ativo.
  const activeThrough = (now: number): number => {
    const elapsed = timeSincePauseOrigin(now, pause);
    const days = Math.floor(elapsed / DAY_MS);
    return days * (DAY_MS - duration) + Math.max(0, elapsed - days * DAY_MS - duration);
  };
  return activeThrough(to) - activeThrough(from);
}

/** Menor valor aceito para baseMs (1 segundo). */
export const MIN_BASE_MS = 1000;
/** Maior valor aceito para baseMs/delay/increment (7 dias). */
export const MAX_TIME_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * Cria o estado de tempo inicial para um jogo com `numPlayers`.
 * (Usado na criação, em `start` e ao redefinir o controle em pre.)
 */
export function newTimeState(
  control: TimeControl,
  numPlayers: number,
  now = Date.now()
): TimeState {
  const base = control.kind === "none" ? 0 : control.baseMs;
  return {
    control,
    updatedAt: now,
    remainingMs: Array.from({ length: numPlayers }, () => base),
    movesMade: Array.from({ length: numPlayers }, () => 0),
    flagged: Array.from({ length: numPlayers }, () => false),
  };
}

/** Quantos jogadores ainda estão no jogo (sem flag). */
export function activeCount(t: TimeState, eliminated: readonly number[] = []): number {
  return t.flagged.filter((flagged, player) => !flagged && !t.reservePaused?.[player] && !eliminated.includes(player)).length;
}

/**
 * Valor "vivo" (ms) do relógio de `player` no instante `now`.
 * - jogador flagged → 0;
 * - `player === current` → desconta o tempo decorrido desde `updatedAt`
 *   (com atraso grátis, quando houver);
 * - `hourglass` → os demais ativos ganham `e/(ativos−1)` em tempo real.
 */
export function displayMs(
  t: TimeState,
  player: number,
  current: number,
  now: number,
  eliminated: readonly number[] = [],
): number {
  if (t.flagged[player] || t.reservePaused?.[player] || eliminated.includes(player)) return 0;
  const c = t.control;
  if (c.kind === "none") return t.remainingMs[player] ?? 0;
  const e = activeElapsedMs(t.updatedAt, now, c.dailyPause);
  if (player === current) {
    if (c.kind === "hourglass") return Math.max(0, t.remainingMs[player] - e);
    // perMove / total: janela de atraso grátis
    return Math.max(0, t.remainingMs[player] - Math.max(0, e - c.delayMs));
  }
  if (c.kind === "hourglass" && !t.reservePaused?.[current]) {
    const k = activeCount(t, eliminated);
    if (k < 2) return t.remainingMs[player];
    // Transferência limitada ao que o atual realmente tem (depois que ele
    // zera, os demais param de ganhar — o flag consolida em seguida).
    const spent = Math.min(e, t.remainingMs[current]);
    return t.remainingMs[player] + spent / (k - 1);
  }
  return t.remainingMs[player];
}

/** O relógio do jogador da vez zerou em `now`? (não faz nada — só checa.) */
export function hasFlagged(t: TimeState, current: number, now: number): boolean {
  if (t.control.kind === "none") return false;
  if (t.flagged[current] || t.reservePaused?.[current]) return false;
  return displayMs(t, current, current, now) <= 0;
}

/**
 * Consolida o tempo decorrido desde `updatedAt` até `now` em `remainingMs`
 * (mutação). Chamar em "fronteiras": jogada, flag, start. Em `hourglass` o
 * gasto do atual é transferido aos demais ativos.
 */
export function settleTime(
  t: TimeState, current: number, now: number, eliminated: readonly number[] = [],
): void {
  const c = t.control;
  if (c.kind === "none" || t.reservePaused?.[current]) {
    t.updatedAt = now;
    return;
  }
  const e = activeElapsedMs(t.updatedAt, now, c.dailyPause);
  if (c.kind === "hourglass") {
    // Gasto limitado ao que o atual tem: a soma dos tempos dos ativos
    // permanece constante mesmo quando o settle acontece depois do zero.
    const spent = Math.min(e, t.remainingMs[current]);
    t.remainingMs[current] = Math.max(0, t.remainingMs[current] - e);
    const k = activeCount(t, eliminated);
    if (k > 1) {
      const share = spent / (k - 1);
      for (let i = 0; i < t.remainingMs.length; i++) {
        if (i !== current && !t.flagged[i] && !t.reservePaused?.[i] && !eliminated.includes(i)) t.remainingMs[i] += share;
      }
    }
  } else {
    t.remainingMs[current] = Math.max(
      0,
      t.remainingMs[current] - Math.max(0, e - c.delayMs)
    );
  }
  t.updatedAt = now;
}

/**
 * Após uma jogada concluída por `current` (chamar DEPOIS de {@link settleTime}
 * com o mesmo `now`): registra a jogada e atualiza o relógio do jogador.
 * - `perMove`: o relógio reseta para o novo orçamento (`base + n×increment`);
 * - `total`: `+incrementMs` no relógio;
 * - `hourglass`: nada (a transferência já aconteceu no settle).
 */
export function applyMoveTime(t: TimeState, current: number, now: number): void {
  t.movesMade[current] = (t.movesMade[current] ?? 0) + 1;
  const c = t.control;
  if (t.reservePaused?.[current]) {
    t.updatedAt = now;
    return;
  }
  if (c.kind === "perMove") {
    t.remainingMs[current] = c.baseMs + t.movesMade[current] * c.incrementMs;
  } else if (c.kind === "total") {
    t.remainingMs[current] = t.remainingMs[current] + c.incrementMs;
  }
  t.updatedAt = now;
}
