// theme.ts — temas e cores do app (interface, tabuleiro e jogadores).
// Tudo é local em localStorage.
// v13: settings.confirmRequired — confirmação da jogada por um único toggle por
// navegador (a auto-confirmação por tempo vira este toggle; padrão = false).
// v12: cores dos jogadores removidas do tema — são por jogo (tela do jogo).
// v11: board.{lastMoveOrigin,lastMoveDest,showLastMoveHighlight} (destaque do último movimento).
// v10: settings.pollIntervalMs (intervalo de atualização da tela do jogo) —
// mantido como fallback de relógio, usado só quando o WebSocket está offline.
// v9: board.wall (cor da parede — peça imóvel sem dono, casa totalmente preenchida).
// v8: settings.autoNextGame (pula para o próximo jogo com vez do usuário após a jogada).
// v7: ajustes de comportamento (settings: som de peça + confirmação automática).
// v6: cores das casas de movimento/captura (board.move / board.capture).
// v5: coordenadas por célula separadas por modo (slice único vs tabuleiro expandido).
// (v4: showCoords no topo + coordFg/coordBg/coordAlign em board — migrado no load.)

import { POLL_MAX_MS, clampPollMs } from "./poll.js";

export const THEME_KEY = "xadrez-theme";
export const THEME_EVENT = "xadrez-theme-changed";

/** Cores da interface. */
export interface InterfaceTheme {
  bg: string;
  card: string;
  text: string;
  muted: string;
  primary: string;
  secondary: string;
  subtle: string;
  danger: string;
  confirm: string;
}

/** Cores e estilo do tabuleiro. */
export interface BoardTheme {
  light: string;
  dark: string;
  viewport: string;
  /** Cor das casas para onde a peça selecionada pode se mover. */
  move: string;
  /** Cor das casas de captura da peça selecionada. */
  capture: string;
  /** Cor da casa destino da jogada pendente (aguardando confirmação). */
  destination: string;
  /** Cor da parede (peça imóvel sem dono; casa totalmente preenchida). */
  wall: string;
  duck: string;
  /** Cor da casa de origem do último movimento realizado. */
  lastMoveOrigin: string;
  /** Cor da casa de destino do último movimento realizado. */
  lastMoveDest: string;
  /** Destacar o último movimento realizado no tabuleiro. */
  showLastMoveHighlight: boolean;
}

export type CoordAlign = "tr" | "tl" | "bl" | "br";

/** Estilo da coordenada por célula. */
export interface CoordStyle {
  /** Mostrar discretamente a coordenada em cada célula. */
  show: boolean;
  /** Cor do texto das coordenadas. */
  fg: string;
  /** Fundo das coordenadas (null = sem fundo). */
  bg: string | null;
  /** Canto da célula onde a coordenada fica. */
  align: CoordAlign;
}

/** Ajustes de comportamento (som + confirmação da jogada). */
export interface SettingsConfig {
  modernInterface: boolean;
  desktopGamePanel: boolean;
  mobileGameShortcuts: boolean;
  quickReplay: boolean;
  gameFilters: boolean;
  pieceCatalog: boolean;
  moveMarkers: boolean;
  /** Som de peça ao ser colocada no tabuleiro (pre) ou ao mover no jogo. */
  moveSound: boolean;
  /** Exigir confirmação (barra com "Confirmar") antes de mover. Quando false
   * (padrão), a jogada é executada na tacada — sem barra de confirmação,
   * sem seletor de promoção. */
  confirmRequired: boolean;
  /** Ao concluir a jogada, salta automaticamente para o próximo jogo ativo em
   * que é a vez do usuário (se houver outro; senão fica na tela atual). */
  autoNextGame: boolean;
  botMemory: boolean;
  botPonder: boolean;
  botContinuous: boolean;
  botEnabled: boolean;
  botThreads: number;
  /** Intervalo de atualização da tela do jogo (ms). Limitado a 500–5000.
   * Jogos com relógio podem forçar um intervalo menor — ver poll.ts. */
  pollIntervalMs: number;
}

export interface ThemeConfig {
  interface: InterfaceTheme;
  board: BoardTheme;
  /** Coordenadas por célula, por modo de exibição (configuráveis separadamente). */
  coords: {
    /** Slice único (um fatia de cada vez). */
    single: CoordStyle;
    /** Tabuleiro completo (modo expandido). */
    expanded: CoordStyle;
  };
  /** Ajustes de comportamento (som, confirmação da jogada). */
  settings: SettingsConfig;
}

/** Cores padrão (atuais do app). */
const DEFAULT_INTERFACE: InterfaceTheme = {
  bg: "#ffffff",
  card: "#ffffff",
  text: "#111827",
  muted: "#6b7280",
  primary: "#2563eb",
  secondary: "#e5e7eb",
  subtle: "#f3f4f6",
  danger: "#dc2626",
  confirm: "#16a34a",
};

const DEFAULT_BOARD: BoardTheme = {
  light: "#f0d9a5",
  dark: "#8b7355",
  viewport: "#1f2937",
  move: "#34a853",
  capture: "#e2674a",
  destination: "#a855f7",
  wall: "#374151",
  duck: "#fbbf24",
  lastMoveOrigin: "#f59e0b",
  lastMoveDest: "#3b82f6",
  showLastMoveHighlight: true,
};

/** Padrões das coordenadas, por modo. */
const DEFAULT_COORDS: ThemeConfig["coords"] = {
  single: { show: false, fg: "#ffffff", bg: null, align: "tr" },
  expanded: { show: false, fg: "#ffffff", bg: null, align: "tr" },
};

/** Padrões dos ajustes de comportamento. */
export const DEFAULT_SETTINGS: SettingsConfig = {
  modernInterface: true,
  desktopGamePanel: true,
  mobileGameShortcuts: true,
  quickReplay: true,
  gameFilters: true,
  pieceCatalog: true,
  moveMarkers: true,
  moveSound: true,
  confirmRequired: false,
  autoNextGame: false,
  botMemory: false,
  botPonder: false,
  botContinuous: false,
  botEnabled: true,
  botThreads: 0,
  pollIntervalMs: POLL_MAX_MS,
};

export const DEFAULT_THEME: ThemeConfig = {
  interface: DEFAULT_INTERFACE,
  board: DEFAULT_BOARD,
  coords: DEFAULT_COORDS,
  settings: DEFAULT_SETTINGS,
};

/**
 * Paleta fixa de 24 cores bem distintas (ΔE mínimo ≈ 1.0 em Oklab, sem
 * duplicatas, validada por busca aleatória). "Aleatório" escolhe uma
 * permutação dela — nunca duas cores idênticas no mesmo jogo.
 */
export const PLAYER_PALETTE: readonly string[] = [
  "#fd6861", "#fc7025", "#f6b26e", "#f8d762", "#fbfb6a", "#b9fe18",
  "#86fe18", "#8ef16c", "#1bff32", "#28ec63", "#63f0af", "#09fcba",
  "#69fbf3", "#4fc3fb", "#649ef1", "#6d83f6", "#5f61fe", "#7e45ff",
  "#9318fd", "#dc76ef", "#ff61ef", "#fc59c3", "#e8599c", "#f44e7c",
];

/** Hash 32-bit unsigned da semente. */
function hash32(seed: string): number {
  let h = 0;
  for (let i = 0; i < seed.length; i++) h = (h * 31 + seed.charCodeAt(i)) | 0;
  return h >>> 0;
}

/** PRNG determinístico (mulberry32) a partir de uma semente numérica. */
function mulberry32(seed: number): () => number {
  let x = seed | 0;
  const next = (): number => {
    x |= 0;
    x = (x + 0x6d2b79f5) | 0;
    let t = Math.imul(x ^ (x >>> 15), 1 | x);
    t = (t + (t ^ (t >>> 7))) * 57 | t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return next;
}

/** Fisher–Yates determinístico: permuta a paleta (a original não muda). */
function permute(random: () => number): string[] {
  const out = [...PLAYER_PALETTE];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

const paletteCache = new Map<string, string[]>();

/**
 * 24 cores do "aleatório por jogo": permutação determinística da paleta.
 * Estável para o mesmo gameId (mesmo índice → mesmo color, reproduzível);
 * cada jogador recebe uma cor diferente da paleta.
 */
export function randomColors(gameId: string): string[] {
  const cached = paletteCache.get(gameId);
  if (cached) return cached;
  const p = permute(mulberry32(hash32(gameId)));
  paletteCache.set(gameId, p);
  return p;
}

/**
 * Cor da peça: prioridade (jogo > aleatório por jogo).
 * - perGameColors[player] (se definido, cor configurada por jogo)
 * - randomColors(gameId) (permutação determinística da paleta)
 */
export function playerColor(
  gameId: string | null,
  playerIndex: number,
  perGameColors?: (string | null)[]
): string {
  const c = perGameColors?.[playerIndex];
  if (typeof c === "string" && c) return c;
  const idx = Math.min(Math.max(0, playerIndex), PLAYER_PALETTE.length - 1);
  return randomColors(gameId ?? "sem-jogo")[idx];
}

/** Mapeia a cor do core (white/black) para índice de jogador. */
export function playerIndexFromColor(c: "white" | "black"): number {
  return c === "white" ? 0 : 1;
}

function isCoordAlign(v: unknown): v is CoordAlign {
  return v === "tr" || v === "tl" || v === "bl" || v === "br";
}

function mergeCoordStyle(raw: unknown, fallback: CoordStyle): CoordStyle {
  const out: CoordStyle = { ...fallback };
  if (raw && typeof raw === "object") {
    const o = raw as Record<string, unknown>;
    if (typeof o.show === "boolean") out.show = o.show;
    if (typeof o.fg === "string") out.fg = o.fg;
    if (typeof o.bg === "string") out.bg = o.bg;
    else if (o.bg === null) out.bg = null;
    if (isCoordAlign(o.align)) out.align = o.align;
  }
  return out;
}

/** Copia profunda do tema padrão (sem referências compartilhadas). */
function cloneDefaultTheme(): ThemeConfig {
  return {
    interface: { ...DEFAULT_THEME.interface },
    board: { ...DEFAULT_THEME.board },
    coords: {
      single: { ...DEFAULT_THEME.coords.single },
      expanded: { ...DEFAULT_THEME.coords.expanded },
    },
    settings: { ...DEFAULT_SETTINGS },
  };
}

function mergeConfig(raw: unknown): ThemeConfig {
  const theme: ThemeConfig = cloneDefaultTheme();
  if (raw && typeof raw === "object" && !Array.isArray(raw)) {
    const o = raw as Partial<ThemeConfig> & { showCoords?: unknown };
    if (o.interface && typeof o.interface === "object") {
      for (const k of Object.keys(DEFAULT_INTERFACE)) {
        if (typeof (o.interface as any)[k] === "string") theme.interface[k as keyof InterfaceTheme] = (o.interface as any)[k];
      }
    }
    if (o.board && typeof o.board === "object") {
      for (const k of ["light", "dark", "viewport", "move", "capture", "destination", "wall", "duck", "lastMoveOrigin", "lastMoveDest"] as const) {
        if (typeof (o.board as any)[k] === "string") theme.board[k] = (o.board as any)[k];
      }
      if (typeof (o.board as any).showLastMoveHighlight === "boolean") theme.board.showLastMoveHighlight = (o.board as any).showLastMoveHighlight;
    }
    // Coordenadas: novo formato é coords.single/expanded. O formato antigo
    // (v4) era showCoords (topo) + board.coordFg/coordBg/coordAlign; sem as
    // chaves novas, os dois modos herdam a configuração antiga.
    const legacyBoard = (o.board ?? {}) as Record<string, unknown>;
    const legacy: CoordStyle = {
      show: typeof o.showCoords === "boolean" ? o.showCoords : false,
      fg: typeof legacyBoard.coordFg === "string" ? legacyBoard.coordFg : DEFAULT_COORDS.single.fg,
      bg: typeof legacyBoard.coordBg === "string" ? legacyBoard.coordBg : null,
      align: isCoordAlign(legacyBoard.coordAlign) ? legacyBoard.coordAlign : "tr",
    };
    const c = (o as { coords?: unknown }).coords;
    const co = c && typeof c === "object" ? (c as Record<string, unknown>) : {};
    theme.coords.single = mergeCoordStyle(co.single, legacy);
    theme.coords.expanded = mergeCoordStyle(co.expanded, legacy);
    // Comportamento (v7): salvamentos antigos sem `settings` herdam o padrão.
    // (JSON pode trazer tipos errados → os `typeof` abaixo rejeitam.)
    const s = o.settings;
    if (s && typeof s === "object") {
      for (const key of [
        "modernInterface", "gameFilters", "pieceCatalog", "moveMarkers",
        "desktopGamePanel", "mobileGameShortcuts", "quickReplay",
      ] as const) {
        if (typeof s[key] === "boolean") theme.settings[key] = s[key];
      }
      if (typeof s.moveSound === "boolean") theme.settings.moveSound = s.moveSound;
      if (typeof s.botMemory === "boolean") theme.settings.botMemory = s.botMemory;
      if (typeof s.botContinuous === "boolean") theme.settings.botContinuous = s.botContinuous;
      if (typeof s.botEnabled === "boolean") theme.settings.botEnabled = s.botEnabled;
      if (typeof s.botThreads === "number" && Number.isInteger(s.botThreads) && s.botThreads >= 0 && s.botThreads <= 32)
        theme.settings.botThreads = s.botThreads;
      if (typeof s.botPonder === "boolean") theme.settings.botPonder = s.botPonder;
      if (typeof s.autoNextGame === "boolean") theme.settings.autoNextGame = s.autoNextGame;
      if (typeof s.pollIntervalMs === "number") theme.settings.pollIntervalMs = clampPollMs(s.pollIntervalMs);
      // Migração (v13): a confirmação automática por tempo virou um toggle
      // simples. Usuário que explicitamente tinha autoConfirm desligado (ou seja,
      // exigia confirmação sempre) → confirmRequired = true; caso contrário o
      // padrão novo (não exigir).
      if (typeof s.confirmRequired === "boolean") {
        theme.settings.confirmRequired = s.confirmRequired;
      } else {
        // SAFETY: `s` is the raw JSON from an old localStorage save — TS can't
        // check it, so the old autoConfirm value is read defensively and only an
        // explicit `enabled: false` maps to confirmRequired = true (everything
        // else falls back to the new default, not requiring confirmation).
        const ac = (s as unknown as Record<string, unknown>).autoConfirm;
        if (ac && typeof ac === "object" && (ac as { enabled?: unknown }).enabled === false) {
          theme.settings.confirmRequired = true;
        }
      }
    }
  }
  return theme;
}

export function loadTheme(): ThemeConfig {
  try {
    const raw = localStorage.getItem(THEME_KEY);
    return raw ? mergeConfig(JSON.parse(raw)) : cloneDefaultTheme();
  } catch {
    return cloneDefaultTheme();
  }
}

export function saveTheme(theme: ThemeConfig): void {
  try {
    localStorage.setItem(THEME_KEY, JSON.stringify(theme));
  } catch {
    // storage cheio — ignora
  }
}

/** Aplica o tema como variáveis CSS no <html>. */
export function applyTheme(theme: ThemeConfig): void {
  const root = document.documentElement;
  const set = (varName: string, value: string) => root.style.setProperty(varName, value);

  set("--ui-bg", theme.interface.bg);
  if (document.body) document.body.style.backgroundColor = theme.interface.bg;
  set("--ui-card", theme.interface.card);
  set("--ui-text", theme.interface.text);
  set("--ui-muted", theme.interface.muted);
  set("--ui-primary", theme.interface.primary);
  set("--ui-secondary", theme.interface.secondary);
  set("--ui-subtle", theme.interface.subtle);
  set("--ui-danger", theme.interface.danger);
  set("--ui-confirm", theme.interface.confirm);

  set("--board-light", theme.board.light);
  set("--board-dark", theme.board.dark);
  set("--board-viewport", theme.board.viewport);
  set("--board-move", theme.board.move);
  set("--board-capture", theme.board.capture);
  set("--board-destination", theme.board.destination);
  set("--board-wall", theme.board.wall);
  set("--duck-color", theme.board.duck);
  set("--board-last-move-origin", theme.board.lastMoveOrigin);
  set("--board-last-move-dest", theme.board.lastMoveDest);
  // Coordenadas por célula: variáveis do slice único (base) e do expandido.
  set("--board-coord-fg", theme.coords.single.fg);
  if (theme.coords.single.bg) {
    set("--board-coord-bg", theme.coords.single.bg);
  } else {
    root.style.removeProperty("--board-coord-bg");
  }
  set("--board-coord-fg-expanded", theme.coords.expanded.fg);
  if (theme.coords.expanded.bg) {
    set("--board-coord-bg-expanded", theme.coords.expanded.bg);
  } else {
    root.style.removeProperty("--board-coord-bg-expanded");
  }
}

/** Dispara o evento de mudança de tema. */
export function dispatchThemeEvent(): void {
  document.dispatchEvent(new CustomEvent(THEME_EVENT, { detail: loadTheme() }));
}

export function isHex(c: string | null | undefined): boolean {
  return !!c && /^#[0-9a-fA-F]{3,8}$/.test(c);
}
