import {
  SCORING_KINDS,
  defaultRules,
  normalizeRules,
  type GameRules,
  type PieceFate,
  type KinglessRule,
  type StaleCheckRule,
  type VictoryMode,
} from "../../core/src/rules";

/**
 * Valida o body de regras (criação/endpoint). Retorna `GameRules` válido.
 * `victory="score"` exige 3+ jogadores (2p é sempre lastKing clássico).
 * Campos ausentes → padrão; valores inválidos → erro 400.
 */
export function parseRules(
  raw: unknown,
  numPlayers: number,
  d: number = 2,
  duckChess = false
): GameRules {
  if (raw === undefined || raw === null) return defaultRules(d);
  if (typeof raw !== "object") {
    throw new Error("rules deve ser um objeto");
  }
  const o = raw as Record<string, unknown>;
  const base = normalizeRules(raw, d);
  const victory = (o.victory ?? base.victory) as VictoryMode;
  if (victory !== "lastKing" && victory !== "score") {
    throw new Error('rules.victory deve ser "lastKing" ou "score"');
  }
  if (victory === "score" && duckChess) {
    throw new Error("O modo Pato usa a vitória pelo último rei ou por afogamento.");
  }
  if (victory === "score" && numPlayers < 3) {
    throw new Error('rules.victory "score" exige 3+ jogadores');
  }
  const pieceFate = (o.pieceFate ?? base.pieceFate) as PieceFate;
  if (pieceFate !== "remove" && pieceFate !== "inert") {
    throw new Error('rules.pieceFate deve ser "remove" ou "inert"');
  }
  const staleCheck = (o.staleCheck ?? base.staleCheck) as StaleCheckRule;
  if (
    staleCheck !== "eliminate" &&
    staleCheck !== "capture" &&
    staleCheck !== "pass"
  ) {
    throw new Error('rules.staleCheck deve ser "eliminate", "capture" ou "pass"');
  }
  const kingless = (o.kingless ?? base.kingless) as KinglessRule;
  if (kingless !== "eliminate" && kingless !== "continue") {
    throw new Error('rules.kingless deve ser "eliminate" ou "continue"');
  }
  if (victory !== "score" && kingless === "continue") {
    throw new Error(
      'rules.kingless "continue" só vale em modo "score"'
    );
  }
  const sc = (
    typeof o.scoring === "object" && o.scoring !== null
      ? o.scoring
      : {}
  ) as Record<string, unknown>;
  const scoring = { ...base.scoring };
  const capRaw = (
    typeof sc.capture === "object" && sc.capture !== null
      ? sc.capture
      : {}
  ) as Record<string, unknown>;
  if (Object.keys(capRaw).length > 0) {
    const capture = { ...scoring.capture };
    for (const k of SCORING_KINDS) {
      const v = capRaw[k];
      if (v !== undefined) {
        if (
          typeof v !== "number" ||
          !Number.isFinite(v) ||
          v < 0 ||
          v > 10000
        ) {
          throw new Error(
            `rules.scoring.capture.${k} deve ser número em [0, 10000]`
          );
        }
        capture[k] = v;
      }
    }
    scoring.capture = capture;
  }
  for (const key of [
    "check",
    "multiCheck",
    "checkmate",
    "kinglessMultiplier",
  ] as const) {
    const v = sc[key];
    if (v !== undefined) {
      if (typeof v !== "number" || !Number.isFinite(v) || v < 0 || v > 10000) {
        throw new Error(`rules.scoring.${key} deve ser número em [0, 10000]`);
      }
      scoring[key] = v;
    }
  }
  return { victory, pieceFate, staleCheck, kingless, scoring };
}
