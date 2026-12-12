// poll.ts — intervalo de atualização da tela do jogo (polling de lista/detalhe).
// Configuração pessoal persistente no navegador (dentro do tema, ver theme.ts)
// + padrão com base no relógio do jogo aberto. O intervalo EFEtivo é o
// mínimo entre os dois, limitado ao intervalo permitido globalmente.
import type { TimeControl } from "@core";

/** Menor intervalo permitido (ms) — abaixo disso, polling excessivo. */
export const POLL_MIN_MS = 500;
/** Maior intervalo permitido (ms) — acima disso, UI defasada. */
export const POLL_MAX_MS = 5000;

/** Tempo total do jogo (hourglass/total) abaixo disso → mínimo do relógio. */
const TOTAL_CLOCK_THRESHOLD_MS = 3_600_000; // 1h
/** Tempo por jogada (perMove) abaixo disso → mínimo do relógio. */
const PER_MOVE_CLOCK_THRESHOLD_MS = 60_000; // 1min

/**
 * Limita qualquer valor ao intervalo permitido (ms).
 * Valores inválidos (não-número, NaN, ±∞) degradam para o máximo.
 */
export function clampPollMs(n: unknown): number {
  const v = typeof n === "number" && Number.isFinite(n) ? Math.round(n) : POLL_MAX_MS;
  return Math.min(POLL_MAX_MS, Math.max(POLL_MIN_MS, v));
}

/**
 * Padrão com base no RELOGIO do jogo (ms):
 * - sem relógio (`none`) → máximo (5s);
 * - `hourglass`/`total` (tempo total por jogador) → mínimo se < 1h;
 * - `perMove` (orçamento por jogada) → mínimo se < 1min;
 * - caso contrário → máximo (5s).
 *
 * O padrão só é aplicado a jogos COM relógio cronometrado — sem relógio a
 * tela não precisa de atualização rápida.
 */
export function pollPatternMs(control: TimeControl | null | undefined): number {
  if (!control || control.kind === "none") return POLL_MAX_MS;
  if (control.kind === "perMove") {
    return control.baseMs < PER_MOVE_CLOCK_THRESHOLD_MS ? POLL_MIN_MS : POLL_MAX_MS;
  }
  return control.baseMs < TOTAL_CLOCK_THRESHOLD_MS ? POLL_MIN_MS : POLL_MAX_MS;
}

/**
 * Intervalo EFEtivo de atualização (ms): mínimo entre a configuração
 * pessoal do jogador (`personal`) e o padrão com base no relógio do jogo
 * (`control`), limitado ao intervalo permitido.
 */
export function effectivePollMs(
  personal: unknown,
  control: TimeControl | null | undefined
): number {
  return clampPollMs(Math.min(clampPollMs(personal), pollPatternMs(control)));
}
