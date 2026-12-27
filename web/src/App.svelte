<script lang="ts">
  import AndroidApkUpdate from "./AndroidApkUpdate.svelte";
  import { android, androidBackEvent, apiFetch, stockfishRuntime } from "./android";
  import { onMount, tick } from "svelte";
  import AxisBar from "./AxisBar.svelte";
  import AppBar from "./AppBar.svelte";
  import AccountDialog from "./AccountDialog.svelte";
  import AdminDialog from "./AdminDialog.svelte";
  import type { AccountTransfer } from "./account-transfers";
  import PieceHelp from "./PieceHelp.svelte";
  import { AXIS_LABELS, pieceOptions as kindOptions } from "./piece-options.js";
  import PlayerColors from "./PlayerColors.svelte";
  import TimeControlPicker from "./TimeControlPicker.svelte";
  import RulesPicker from "./RulesPicker.svelte";
  import {
    Board,
    PIECE_FAMILIES,
    DEFAULT_PROMOTION_OPTIONS,
    type BoardSnapshot,
    type PieceFamily,
    type GameResult,
    type HistoryEntry,
    type HistoryMoveEntry,
    displayMs,
    isClockPaused,
    isDailyClockPause,
    defaultRules,
    PROMOTION_KINDS,
    RANDOM_2D_PRESETS,
    type Random2DPreset,
    playersInCheck,
    teamScore,
    type TimeControl,
    type TimeState,
    type GameRules,
  } from "@core";
  import {
    createSimulation,
    simulateMove,
    simLegalMoves,
    type SimulationState,
  } from "./simulation.js";
  import {
    loadTheme,
    applyTheme,
    playerColor,
    THEME_EVENT,
    type ThemeConfig,
  } from "./theme.js";
  import { effectivePollMs } from "./poll.js";
  import {
    openWs,
    closeWs,
    onWsStatus,
    onWsMessage,
    setBotBrowser,
    rejectBotTask,
    type WsMessage,
    type WsStatus,
  } from "./ws.js";
  import BotTimeForm from "./BotTimeForm.svelte";
  import ReserveBotForm from "./ReserveBotForm.svelte";
  import BotSettings from "./BotSettings.svelte";
  import BotRatings from "./BotRatings.svelte";
  import { isClassicalStart, supportsStockfishStart } from "@core/stockfish";
  import { BotService } from "@core/bot-service";
  import type { AnalysisStats, Fleet } from "@core/continuous";
  import { browserWorker, launchForecast } from "./browser-service";
  import { hasDeepSearch, type BotStyle, BOT_STYLES, BOT_LEVELS, defaultBotMs, reserveBotThinkMs, isBotBudget, type ReserveBotConfig, type BotLevel, type BotTask, type StrategistNodeLimit } from "@core/bots";
  import { playPlaceSound, unlockPlaceSound } from "./sound.js";
  import { resolveMode, LEGACY_LAYOUT_KEY, type AutoLayout } from "./layout.js";

  type Status = "pre" | "active" | "finished";

  /** Ordenação da listagem de jogos (escolha do usuário, localStorage). */
  type SortMode = "mine" | "created-desc" | "created-asc" | "recent";

  type User = {
    id: string;
    name: string;
    createdAt: string;
    isAdmin: boolean;
    isRootAdmin: boolean;
    /** Admin ainda usa a senha padrão → sugerir trocar (login/boot). */
    suggestPasswordChange?: boolean;
  };
  type AuthenticatedUser = User & { token: string };

  type PromotionPlane = { axis: number; value: number };

  type PlayerInfo = {
    id: number;
    userId: string | null;
    /** Nome exibido do slot (em slot de convidado = nome do convidado). */
    name: string;
    /** Convidado sem conta: joga no mesmo aparelho (dono = userId). */
    guestName: string | null;
    registered: boolean;
    /** Convidado sem conta: joga no mesmo aparelho (criador joga na tela). */
    guest: boolean;
    botLevel?: BotLevel | null;
    reserved?: boolean;
    reserveTakenOver?: boolean;
    reserveCalled?: boolean;
    canCallReserve?: boolean;
    canCancelForReserve?: boolean;
    entered?: boolean;
    botStyle?: BotStyle | null;
    botThinkMs?: number | null;
    botNodeLimit?: StrategistNodeLimit | null;
  };

  type GameSummary = {
    id: string;
    name: string;
    d: number;
    sizes: number[];
    status: Status;
    championshipId?: string;
    reserveBot?: ReserveBotConfig | null;
    championshipModel?: boolean;
    generatedMatch?: boolean;
    cancelledChampionship?: boolean;
    cancelledAt?: string;
    cancelReason?: "absence";
    entryDeadline?: string;
    waitingForEntry?: boolean;
    scheduledAt?: string;
    scheduleBlocker?: string | null;
    duckChess?: boolean;
    currentPlayer: number;
    numPlayers: number;
    promotions: (PromotionPlane | null)[];
    /** Peças em que o peão pode se promover, por jogador (criador define em pre). */
    promotionOptions: string[][];
    turnOrder: number[];
    teams?: number[];
    creator: { id: string; name: string };
    players: PlayerInfo[];
    createdAt: string;
    startedAt: string | null;
    finishedAt: string | null;
    lastUpdatedAt: string;
    playerColors: (string | null)[];
    playerOutlineColors: (string | null)[];
    /** Estado de tempo (server-authoritative; o client deriva o display).
     * `serverNow` = relógio do servidor no momento da resposta (calibração
     * do display — corrige relógios de client/servidor desincronizados). */
    time: TimeState & { serverNow?: number };
    /** Resultado (null até o jogo terminar). `resign`: `by` = slot de quem
     * desistiu (null = criador sem slot); `winner` = próximo da vez. */
    result: GameResult | null;
    /** Proposta de empate pendente (null = nenhuma). */
    drawProposal: DrawProposal | null;
    /** Regras de vitória/eliminação (3+ jogadores; 2p = clássico). */
    rules: GameRules;
    /** Pontuação por jogador (sempre calculada pelo servidor). */
    scores: number[];
    /** Jogadores eliminados (sem rei). */
    eliminated: number[];
    /** Histórico de pontos (mais recente por último). */
    scoreLog: ScoreLogEntry[];
    /** Último jogador que moveu (null = nenhum ainda). */
    lastMover: number | null;
    /** Histórico de jogadas + evento final (server-authoritative). */
    history: HistoryEntry[];
    /** Jogadores em xeque no estado atual. */
    inCheck: number[];
  };

  const championshipScoring = {
    gamePoints: "Somar capturas, xeques e xeques-mates de todos os jogadores",
    result: "Contar apenas vitória ou empate",
  };
  type ChampionshipScoring = keyof typeof championshipScoring;
  type FixtureMode = "single" | "permutations" | "elimination";

  type Championship = {
    id: string;
    name: string;
    creatorId: string;
    scoring: ChampionshipScoring;
    reserveBot?: ReserveBotConfig | null;
    noShowMinutes?: number | null;
    defaultNoShowMs?: number;
    cancelledAt?: string;
    status: Status;
    queuedMatches?: number;
    stockfishAvailable?: boolean;
    model: { id: string; name: string; seats: number; blocker: string | null } | null;
    matches: Array<{
      id: string;
      name: string;
      status: Status;
      cancelledAt?: string;
      cancelReason?: "absence";
      scheduledAt?: string;
      scheduleBlocker?: string;
      scoring: boolean;
      round?: number;
      replay?: boolean;
      players: (string | null)[];
      reserveVacancies?: number[];
      cancelReserveSlot?: number;
      winner?: string;
      advances?: string;
    }>;
    standings: Array<{ id: string; name: string; played: number; timeouts: number; points: number }>;
  };

  /** Entrada do histórico de pontos. */
  type ScoreLogEntry = {
    player: number;
    delta: number;
    reason: string;
    at: string;
  };

  /** Proposta de empate pendente. Aceite de um usuário cobre todos os slots
   * que ele tem (inclui convidados); termina quando todos os outros aceitarem. */
  type DrawProposal = { by: number; byUserId: string; accepts: number[]; at: string };

  /** Convite pendente (criador, pre): usuário convidado + slot vazio. */
  type GameInvite = {
    id: string;
    userId: string;
    userName: string;
    slot: number;
    invitedAt: string;
  };

  /** Convite na home (lista plana do usuário logado; jogos em pre). */
  type MyInvitation = {
    id: string;
    gameId: string;
    gameName: string;
    status: Status;
    d: number;
    sizes: number[];
    numPlayers: number;
    slot: number;
    creatorId: string;
    creatorName: string;
    invitedAt: string;
    scheduledAt?: string;
  };

  /** Usuário cadastrado (lista do picker de convites; sem dados de senha). */
  type UserSummary = { id: string; name: string };

  type GameDetail = GameSummary & { board: BoardSnapshot };

  /** Mensagem de chat (jogadores + expectadores; server-authoritative, cap 200). */
  type ChatMessage = {
    id: string;
    userId: string;
    name: string;
    text: string;
    at: string;
  };
  /** Resposta dos endpoints de chat (GET/POST /games/:id/chat…). */
  type ChatResponse = { chat: ChatMessage[]; chatBans: string[] };

  // Template de tabuleiro. Pessoal = localStorage (sem creatorId);
  // global = backend (tem creatorId/creatorName).
  type TemplatePiece = { position: number[]; kind: string; player: number };
  type BoardTemplate = {
    id: string;
    name: string;
    d: number | null;
    sizes: number[] | null;
    numPlayers: number | null;
    pieces: TemplatePiece[];
    preset?: Random2DPreset;
    promotions?: (null | { axis: number; value: number })[] | null;
    playerColors?: (string | null)[] | null;
    teams?: number[];
    creatorId?: string;
    creatorName?: string;
    createdAt?: string;
  };

  const API = "/api";
  const USER_KEY = "xadrez-user-id";
  const TPL_KEY = "xadrez-templates";
  const TPL_FAVORITES_KEY = "xadrez-template-favorites";
  const SORT_KEY = "xadrez-sort";
  const CHAT_HIDE_KEY = "xadrez-chat-hide-spec";

  // Estado geral
  let user: User | null = null;
  let sessionToken = "";
  let accountDialog: "transfer" | "password" | null = null;
  let adminDialogOpen = false;
  let advancedMode = localStorage.getItem("xadrez-setup-mode") === "advanced";
  let basicModel = "standard";
  $: basicPre = !advancedMode && game?.status === "pre";
  $: canAdministerGame = !!game && !!user && (user.id === game.creator.id || isAdmin(user));
  $: canManageGame = canAdministerGame && !game?.generatedMatch && !game?.cancelledChampionship;
  $: canStartGame = canManageGame && game?.status === "pre" && !game.scheduledAt && !game.championshipModel &&
    game.players.every((p) => p.registered) && game.promotions.every((p) => p !== null);

  function setAdvancedMode(advanced: boolean): void {
    if (advanced === advancedMode) return;
    advancedMode = advanced;
    openPlayerCard = null;
    localStorage.setItem("xadrez-setup-mode", advanced ? "advanced" : "basic");
  }
  let accountTransfers: AccountTransfer[] = [];
  let transferRequest = 0;
  let games: GameSummary[] = [];
  let championships: Championship[] = [];
  let hiddenFinishedChampionships = new Set<string>();
  let championshipsPage = new URLSearchParams(window.location.search).has("campeonatos");
  let championshipRequest = 0;
  let championshipName = "";
  let championshipScore: ChampionshipScoring = "gamePoints";
  let championshipDraftId = "";
  let openChampionships = new Set<string>();
  let fixturesChampionshipId = "";
  let fixtureMode: FixtureMode = "single";
  let roster: string[] = [];
  let championshipUsers: UserSummary[] = [];
  let rosterSearch = "";
  let scheduleDraft = "";
  let scheduleEdit = "";
  let createPanel: HTMLDivElement;
  let game: GameDetail | null = null;
  let message = "";
  let error = "";
  let loading = false;
  let offline = false;   // token válido, mas servidor fora do ar no boot
  let booting = true;    // validando a sessão antes de mostrar algo
  // Ordenação da listagem (escolha do usuário, persistida em localStorage).
  let listSort: SortMode = loadSortMode();
  $: sortedGames = sortGames(games, listSort, user);
  // Jogo ativo em que a vez é do usuário logado (ordem da listagem).
  $: myTurnGames = sortedGames.filter((g) => isTheirTurn(g, user));
  // Próximo do ciclo (ordem fixa da listagem → clicando sempre, o ciclo
  // passa por todos os jogos com vez ativa); null = nenhum além do atual.
  $: nextTurnGame = (() => {
    if (!game) return null;
    const i = myTurnGames.findIndex((g) => g.id === game.id);
    if (i === -1) return myTurnGames.length > 0 ? myTurnGames[0] : null;
    return myTurnGames.length > 1 ? myTurnGames[(i + 1) % myTurnGames.length] : null;
  })();

  // Renomear jogo (apenas o criador)
  let editingGameId: string | null = null;
  let newName = "";
  let renameLoading = false;

  // Tema (cores de interface, tabuleiro e jogadores)
  let theme: ThemeConfig = loadTheme();

  // Tela de auth
  type AuthMode = "login" | "register";
  let authMode: AuthMode = "login";
  let authName = "";
  let authPassword = "";
  let authConfirm = "";
  let authError = "";
  let authLoading = false;

  // Sugestão de trocar a senha padrão do admin (abre no login/boot).
  let pwChangeOpen = false;
  let newPw = "";
  let newPwConfirm = "";
  let pwChangeError = "";
  let pwChanging = false;

  // Tabuleiro
  let selected: string | null = null;
  let legal = new Set<string>();
  /** Casas da peça selecionada: "move" (casa vazia) ou "cap" (captura).
   * Derivado para o template: em legacy mode o Svelte não rastreia `legal`/
   * `selected`/`game` lidos dentro de funções chamadas no template. */
  let legalTargets = new Map<string, "move" | "cap">();
  $: legalTargets = (() => {
    const m = new Map<string, "move" | "cap">();
    if (game == null || selected == null || legal.size === 0) return m;
    const fromPos = selected.split("_").map(Number);
    const fromPiece = sim
      ? sim.board.get(fromPos)
      : game.board.cells[selected];
    if (!fromPiece) return m;
    for (const key of legal) {
      const toPos = key.split("_").map(Number);
      const piece = sim
        ? sim.board.get(toPos)
        : game.board.cells[key];
      m.set(key, piece && piece.player !== fromPiece.player ? "cap" : "move");
    }
    return m;
  })();
  let setupDimensions = "2";
  let setupSizes = "8,8";
  let customSetupSizes = false;
  let setupNumPlayers = "2";
  let setupDuck = false;
  let pieceSearch = "";
  let pieceFamily: PieceFamily | "all" | "original" = "all";
  let promotionSearch = "";
  let gameSearch = "";
  let gameStatusFilter: "all" | Status = "all";
  let setupTime: TimeControl = { kind: "none" };
  // Regras em edição no form de criação (só aparece para 3+ jogadores).
  let setupRules: GameRules = defaultRules();
  let pieceKind: string = "queen";
  let placingPlayer = 0;

  // Templates de tabuleiro: pessoais (localStorage) + globais (backend).
  let templates: BoardTemplate[] = [];
  let localTemplates: BoardTemplate[] = loadLocalTemplates();
  let templateFavorites = loadTemplateFavorites();
  let selectedTemplateId: string | null = null;
  // "Salvar como modelo" (tela de configuração, só o criador).
  let saveTplOpen = false;
  let tplName = "";
  let tplScope: "local" | "global" = "local";

  // Zoom / pan do tabuleiro
  let zoom = 1;
  let panX = 0;
  let panY = 0;
  // Fatia visível de cada eixo (ordem do core: X=0, Z=1, Y=2, W=3).
  let slice0 = 0;
  let slice1 = 0;
  let slice2 = 0;
  let slice3 = 0;
  let yBarSide: "left" | "right" =
    (localStorage.getItem("xadrez-ybar-side") ?? "right") === "left" ? "left" : "right";
  function setYBarSide(v: "left" | "right"): void {
    yBarSide = v;
    localStorage.setItem("xadrez-ybar-side", v);
  }
  let suppressClick = false;
  let expanded = false;

  // Eixos de exibição: permutação dos eixos existentes (0..d-1).
  // order[0] = horizontal (colunas), order[1] = vertical (linhas),
  // order[2]/order[3] = fatias ocultas (quando d>=3 / d===4).
  // axisFlip[a] = eixo `a` exibido invertido (coord core = sizes[a]-1-v).
  // Permutação + inversão cobre TODAS as orientações do tabuleiro
  // (2D: 8 = 4 rotações + 4 espelhos; 3D: 48; 4D: 384) — só trocar X por Z
  // daria 2 posições em 2D, insuficiente para "girar o tabuleiro".
  // Mudança puramente visual, só neste navegador; salva por jogo em
  // localStorage (xadrez-axes-<id>).
  let axisOrder: number[] = [0, 1];
  let axisFlip: boolean[] = [false, false];
  let axisPanelOpen = false;
  let swapSel: number | null = null;
  let axisSwapEl: HTMLElement | null = null;

  // Sobrescreve as coordenadas de forma TEMPORÁRIA (botão rápido "#" no
  // tabuleiro): null = usar a configuração salva do modo em exibição.
  // Não é persistida; reseta em resetBoard e quando o painel do tema muda.
  let coordsOverride: boolean | null = null;
  $: coordsVisible =
    coordsOverride !== null
      ? coordsOverride
      : (expanded ? theme.coords.expanded.show : theme.coords.single.show);

  // --- Switch "Plano de promoção" (exibir as casas do plano de cada
  // jogador, na cor da peça daquele jogador). Persistido no navegador.
  let showPromotions = localStorage.getItem("xadrez-show-promotions") === "1";
  function toggleShowPromotions(): void {
    showPromotions = !showPromotions;
    try { localStorage.setItem("xadrez-show-promotions", showPromotions ? "1" : "0"); } catch { /* ignore */ }
  }
  // Mapa casa→marca de promoção (mapa vazio quando desativado/sem jogo):
  // a chave é a posição core ("x_z_y_w") e o valor traz a classe da casa e
  // a cor da peça do dono do plano (--promo-color). Primeiro dono (ordem de
  // slots) vence quando dois planos coincidem na mesma casa.
  $: promoMarks = (() => {
    if (!showPromotions || !game) return null;
    const sizes = game.sizes ?? [];
    const planes = game.promotions ?? [];
    const d = Math.min(game.d ?? sizes.length, sizes.length);
    const map = new Map<string, { cls: string; style: string }>();
    if (d === 0 || !planes.some((p) => p !== null)) return map;
    const pos = new Array(d).fill(0);
    const iterate = (axis: number): void => {
      if (axis >= d) {
        const key = pos.join("_");
        for (let i = 0; i < planes.length; i++) {
          const p = planes[i];
          if (p && p.axis >= 0 && p.axis < d && pos[p.axis] === p.value) {
            const color = playerColor(game!.id, i, game!.playerColors);
            map.set(key, { cls: "promo-mark", style: `--promo-color: ${color};` });
            break;
          }
        }
        return;
      }
      for (let v = 0; v < sizes[axis]; v++) {
        pos[axis] = v;
        iterate(axis + 1);
      }
    };
    iterate(0);
    return map;
  })();

  // --- Layout automático: retrato ou paisagem (sem configuração do usuário) ---
  // Descarta a chave obsoleta da configuração antiga (modos fixos).
  try { localStorage.removeItem(LEGACY_LAYOUT_KEY); } catch { /* ignore */ }

  type GamePanel = "history" | "chat" | "game";
  const gamePanels = [
    { id: "history", label: "Jogadas" },
    { id: "chat", label: "Chat" },
    { id: "game", label: "Partida" },
  ] as const;
  let panelView: GamePanel = "history";
  let drawerOpen = false;
  let dockVisible = true;

  function openGamePanel(view?: GamePanel): void {
    if (view) panelView = view;
    if (wideGamePanel) dockVisible = true;
    else drawerOpen = true;
  }

  function showGameDrawer(node: HTMLDialogElement) {
    node.showModal();
    return { destroy: () => { if (node.open) node.close(); } };
  }

  function closeGameDrawerOnBackdrop(event: MouseEvent): void {
    const dialog = event.currentTarget as HTMLDialogElement;
    const bounds = dialog.getBoundingClientRect();
    if (event.target === dialog && (event.clientX < bounds.left || event.clientX > bounds.right ||
      event.clientY < bounds.top || event.clientY > bounds.bottom)) dialog.close();
  }

  let panLocked = localStorage.getItem("xadrez-pan-lock") === "1";
  let fitZoomScale = 1;      // zoom usado pelo fitAll (fit)
  let userZoomed = false;    // zoom/pinça/wheel depois do fit (respeita resize)
  let vpSize = { w: window.innerWidth, h: window.innerHeight };
  $: layoutMode = resolveMode(vpSize.w, vpSize.h) as AutoLayout;
  $: wideGamePanel = theme.settings.desktopGamePanel && layoutMode === "landscape" && vpSize.w >= 1160;
  $: mobileGameShortcuts = theme.settings.mobileGameShortcuts && layoutMode === "portrait" && vpSize.w < 768;
  $: if (wideGamePanel) drawerOpen = false;

  function updateAppbarVar(): void {
    const bar = document.querySelector(".appbar");
    const h = bar?.getBoundingClientRect().height ?? 0;
    document.documentElement.style.setProperty("--appbar-h", `${Math.round(h)}px`);
  }
  $: if (user) {
    if (typeof window !== "undefined") {
      requestAnimationFrame(() => updateAppbarVar());
    }
  }
  let boardRowEl: HTMLDivElement | null = null;

  /** Largura reservada pelas barras de eixo (quando visíveis). Em retrato as
   *  barras ficam empilhadas abaixo do quadro — não consomem largura. */
  function barsChrome(): number {
    if (layoutMode === "portrait") return 0;
    let total = 0;
    if (hasA2 && !expanded) total += 58; // barra (48) + gap (10)
    if (hasA3 && !expanded) total += 58;
    return total;
  }

  /** Altura reservada pelas barras de eixo em retrato (horizontal, abaixo). */
  function barsVerticalChrome(): number {
    if (layoutMode !== "portrait") return 0;
    if (expanded) return 0;
    let total = 0;
    if (hasA2) total += 56; // barra (48) + gap (8)
    if (hasA3) total += 56;
    return total;
  }

  function measureBoard(): void {
    if (boardRowEl == null || boardFrameEl == null || game == null) return;
    const availW = boardRowEl.clientWidth - barsChrome();
    const availH = isPreMode() ? 600 : boardRowEl.clientHeight - barsVerticalChrome();
    const size = Math.max(1, Math.min(availW, availH));
    boardFrameEl.style.width = `${size}px`;
    boardFrameEl.style.height = `${size}px`;
    if (viewportEl) viewportEl.style.height = "";
  }

  function isPreMode(): boolean {
    return game?.status === "pre";
  }

  function watchBoardLayout(node: HTMLElement) {
    let frame = 0;
    const observer = new ResizeObserver(() => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        if (!userZoomed) fitAll();
        else if (expanded) layoutExpandedFrame();
        else measureBoard();
      });
    });
    observer.observe(node);
    return {
      destroy() {
        observer.disconnect();
        cancelAnimationFrame(frame);
      },
    };
  }

  function togglePanLock(): void {
    panLocked = !panLocked;
    try { localStorage.setItem("xadrez-pan-lock", panLocked ? "1" : "0"); } catch { /* ignore */ }
  }

  // Derivado explícito (não-função): o compilador legado só rastreia variáveis
  // referenciadas direto no $: — chamar panEnabled() aqui não re-avaliaria
  // quando o zoom muda (a função lê zoom/fitZoomScale internamente).
  $: panEnabledNow =
    game != null &&
    !panLocked &&
    (expanded ||
      fitZoomScale <= 0 ||
      Math.abs(zoom - fitZoomScale) / fitZoomScale >= 0.02);

  type PendingAction = { type: "move"; from: string; to: string; duckTo?: string };
  $: duckPlacement = (() => {
    if (!pendingAction || !game?.duckChess) return null;
    const board = sim?.board ?? Board.fromSnapshot(game.board);
    const from = pendingAction.from.split("_").map(Number);
    const to = pendingAction.to.split("_").map(Number);
    if (!board.requiresDuckPlacement(from, to)) return null;
    // A simulação permite escolher peças de qualquer jogador.
    const previous = board.currentPlayer;
    const mover = board.get(from)?.player;
    if (mover === undefined || mover < 0) return null;
    board.setCurrentPlayer(mover);
    try {
      const move = board.legalMoves(from).find((m) => m.to.join("_") === pendingAction?.to);
      return move ? { board, move } : null;
    } finally {
      board.setCurrentPlayer(previous);
    }
  })();
  $: selectedJoker = selected && viewCells?.[selected]?.kind === "joker"
    ? (sim?.board.jokerPattern(viewCells[selected].player) ??
      (!sim ? game?.board.jokerPatterns?.[viewCells[selected].player] : null))
    : undefined;
  let pendingAction: PendingAction | null = null;

  // ─── Simulação (por navegador; local por jogo; não afeta o jogo real) ───
  // Quando `sim` é não-nulo, TODA a leitura do estado do jogo no tabuleiro,
  // histórico, resultado e ranking lê a simulação (nunca a API real).
  let sim: SimulationState | null = null;
  // Comprimento do histórico do jogo real na entrada da simulação — as
  // entradas acima dele são marcadas como simuladas.
  let simBaseHistoryLength = 0;

  $: simMode = sim !== null;
  // Casas do tabuleiro exibidas: simulação (quando ativa) · senão o real.
  $: viewCells = sim
    ? (sim.board.snapshot().cells as Record<string, { kind: string; player: number }>)
    : (game?.board.cells ?? null);
  $: viewHistory = sim ? sim.history : (game?.history ?? []);
  $: viewScores = sim ? sim.scores : (game?.scores ?? []);
  $: viewEliminated = sim ? sim.eliminated : (game?.eliminated ?? []);
  $: viewInCheck = sim ? playersInCheck(sim.board) : (game?.inCheck ?? []);
  $: viewCurrentPlayer = sim ? sim.board.currentPlayer : (game?.board.currentPlayer ?? 0);
  $: viewResult = sim ? sim.result : (game?.result ?? null);

  function promotionForMove(g: GameDetail, from: string, to: number[], board?: Board) {
    const piece = board ? board.get(from.split("_").map(Number)) : g.board.cells[from];
    if (piece?.kind !== "pawn") return null;
    const plane = (board?.promotions ?? g.promotions)[piece.player];
    if (!plane || to[plane.axis] !== plane.value) return null;
    const options = (board?.promotionOptions ?? g.promotionOptions)?.[piece.player];
    return options?.length ? { player: piece.player, options } : null;
  }
  $: pendingPromo = game && pendingAction
    ? promotionForMove(game, pendingAction.from, pendingAction.to.split("_").map(Number), sim?.board)
    : null;
  $: promoteOnChoice = !!pendingPromo && !theme.settings.confirmRequired && !duckPlacement;

  // Escolha de peça da promoção; padrão = rainha se permitida, senão a 1ª
  // opção. Reseta só quando a jogada pendente muda (não a cada polling —
  // senão o recarregamento a 5s apaga a escolha do usuário).
  let promoChoice: string | null = null;
  let promoChoiceKey: string | null = null;
  $: pendingMoveKey = pendingAction ? pendingAction.from + ">" + pendingAction.to : null;
  // Casa que receberá a peça quando a jogada pendente for concluída.
  $: destKey = pendingAction ? pendingAction.to : null;
  // Último movimento realizado (casa de origem e de destino) — somente
  // visual, derivado do histórico do jogo (ao vivo; oculto em replay e
  // quando o destaque está desligado no tema). As chaves são na ordem do
  // core (mesma forma do `game.board.cells` e de `cellKeyAt`).
  $: lastMove = (() => {
    if (!game || !theme.board.showLastMoveHighlight) return null;
    if (sim) {
      const moves = sim.history.filter((e): e is HistoryMoveEntry => e.type === "move");
      const m = moves[moves.length - 1];
      return m ? { origin: m.from.join("_"), dest: m.to.join("_") } : null;
    }
    if (replayStep > 0) return null;
    const moves = game.history.filter((e): e is HistoryMoveEntry => e.type === "move");
    const m = moves[moves.length - 1];
    if (!m) return null;
    return { origin: m.from.join("_"), dest: m.to.join("_") };
  })();
  $: if (pendingMoveKey !== promoChoiceKey) {
    promoChoiceKey = pendingMoveKey;
    if (pendingMoveKey === null) {
      promoChoice = null;
    } else {
      const opts = pendingPromo?.options ?? [];
      promoChoice = opts.includes("queen") ? "queen" : opts[0] ?? null;
    }
  }

  // Navegação do tabuleiro (pointer)
  let viewportEl: HTMLDivElement | null = null;
  let boardContentEl: HTMLDivElement | null = null;
  let boardFrameEl: HTMLDivElement | null = null;
  let confirmBarEl: HTMLDivElement | null = null;
  let activePointer: number | null = null;
  let downSX = 0;
  let downSY = 0;
  let downPanX = 0;
  let downPanY = 0;
  let pinchBaseDist = 0;
  let pinchBaseZ = 0;
  let pinchB0x = 0;
  let pinchB0y = 0;
  let moved = false;
  const ptrs = new Map<number, { x: number; y: number }>();

  const MIN_ZOOM = 0.5;
  const MAX_ZOOM = 3;
  const MIN_ZOOM_EXPANDED = 0.05;
  const MAX_ZOOM_EXPANDED = 100;

  function clampZoom(z: number): number {
    const lo = Math.min(expanded ? MIN_ZOOM_EXPANDED : MIN_ZOOM, fitZoomScale);
    const hi = expanded ? MAX_ZOOM_EXPANDED : MAX_ZOOM;
    return Math.max(lo, Math.min(hi, z));
  }

  function clampPan(): void {
    if (viewportEl == null) return;
    const r = viewportEl.getBoundingClientRect();
    const B = r.width * zoom;
    panX = Math.max(-B, Math.min(panX, r.width));
    panY = Math.max(-B, Math.min(panY, r.height));
  }

  function resetBoard(): void {
    zoom = 1;
    panX = 0;
    panY = 0;
    slice0 = 0;
    slice1 = 0;
    slice2 = 0;
    slice3 = 0;
    suppressClick = false;
    expanded = false;
    coordsOverride = null;
    userZoomed = false;
    fitZoomScale = 1;
    requestAnimationFrame(() => {
      fitAll();
    });
  }

  function fitZoom(): void {
    fitAll();
  }

  function layoutExpandedFrame(): void {
    if (boardRowEl == null || boardFrameEl == null || boardContentEl == null || viewportEl == null) return;
    // Em jogo, a linha flexível já desconta os controles, o aviso e a confirmação.
    const availW = Math.max(1, boardRowEl.clientWidth);
    const availH = Math.max(1, isPreMode() ? vpSize.h - 240 : boardRowEl.clientHeight);
    const maxWidth = isPreMode() ? Math.min(availW, 600) : availW;

    boardFrameEl.style.height = "";
    boardFrameEl.style.width = `${maxWidth}px`;
    const ratio = maxWidth / Math.max(1, boardContentEl.offsetHeight);
    const width = Math.min(maxWidth, Math.max(160, Math.round(availH * ratio)));
    boardFrameEl.style.width = `${width}px`;

    // Os rótulos e os espaços entre fatias têm altura fixa, mesmo em quadros estreitos.
    viewportEl.style.height = `${Math.min(availH, boardContentEl.offsetHeight)}px`;
  }

  function onWindowResize(): void {
    vpSize = { w: window.innerWidth, h: window.innerHeight };
    updateAppbarVar();
    if (game !== null) requestAnimationFrame(() => fitAll());
  }

  function fitAll(): void {
    if (game == null || viewportEl == null || boardContentEl == null) return;
    if (expanded) layoutExpandedFrame();
    else measureBoard();
    const v = viewportEl.getBoundingClientRect();
    const naturalW = boardContentEl.offsetWidth;
    const naturalH = boardContentEl.offsetHeight;
    if (v.width <= 0 || v.height <= 0 || naturalW <= 0 || naturalH <= 0) return;
    const scale = Math.min(v.width / naturalW, v.height / naturalH);
    zoom = scale;
    panX = expanded ? (v.width - naturalW * zoom) / 2 : 0;
    panY = 0;
    clampPan();
    fitZoomScale = zoom;
    userZoomed = false;
  }

  /**
   * Alterna entre o modo expandido (todos os fatias Y/W visíveis de uma
   * vez, com o zoom reduzido até caber na tela) e o modo de um único
   * tabuleiro.
   */
  function toggleExpanded(): void {
    if (game == null || game.d < 3) {
      expanded = false;
      return;
    }
    expanded = !expanded;
    requestAnimationFrame(() => fitAll());
  }

  /** Botão rápido "#": liga/desliga as coordenadas sem salvar nas config. */
  function toggleCoordsQuick(): void {
    const next = !coordsVisible;
    const saved = expanded ? theme.coords.expanded.show : theme.coords.single.show;
    coordsOverride = next === saved ? null : next;
  }

  function zoomBy(f: number): void {
    if (viewportEl == null) return;
    userZoomed = true;
    const r = viewportEl.getBoundingClientRect();
    const cx = r.width / 2;
    const cy = r.height / 2;
    const oldZ = zoom;
    const z = clampZoom(oldZ * f);
    const nx = (cx - panX) / oldZ;
    const ny = (cy - panY) / oldZ;
    zoom = z;
    panX = cx - nx * z;
    panY = cy - ny * z;
    clampPan();
  }

  /**
   * Coordenadas parametrizadas, usadas nos dois modos: único slice
   * (v2/v3 = sliceA2/sliceA3 abaixo) e expandido (v2/v3 dos each).
   * Os valores vêm na ORDEM DE EXIBIÇÃO (slot 0 = horizontal, 1 =
   * vertical, 2/3 = fatias ocultas) e o `order` (eixo core de cada slot,
   * lido no template) devolve a posição na ordem do core. v2/v3 = null
   * quando o eixo não existe (2D/3D).
   *
   * PEGADINHA REATIVIDADE: o template SEMPRE passa os valores e o order
   * explicitamente. Se a função lesse slice0..3/axisOrder por dentro, o
   * compilador (legacy mode) não rastrearia as leituras (fica tudo dentro
   * de $.untrack) e o tabuleiro NÃO atualizaria ao trocar de slice ou de
   * eixo — só quando o `game` inteiro mudasse (polling de 5s).
   * flipRev (por eixo core): null = direção normal; m = invertido
   * (coord core = m - v, com m = sizes[eixo]-1).
   */
  function cellCoordsAt(
    v0: number,
    v1: number,
    v2: number | null,
    v3: number | null,
    order: number[],
    flipRev: (number | null)[],
  ): number[] {
    const pos: number[] = new Array(order.length).fill(0);
    const m0 = flipRev[order[0]];
    const m1 = flipRev[order[1]];
    pos[order[0]] = m0 === null ? v0 : m0 - v0;
    pos[order[1]] = m1 === null ? v1 : m1 - v1;
    if (v2 !== null) {
      const m2 = flipRev[order[2]];
      pos[order[2]] = m2 === null ? v2 : m2 - v2;
    }
    if (v3 !== null) {
      const m3 = flipRev[order[3]];
      pos[order[3]] = m3 === null ? v3 : m3 - v3;
    }
    return pos;
  }

  // Eixos exibidos em cada slot (0=horizontal, 1=vertical, 2/3=fatias
  // ocultas). hasA2/hasA3 = eixo existe (d>=3 / d===4). O template lê
  // hasA2/hasA3/a0..a3/sliceA2/sliceA3 (e axisOrder) diretamente para que
  // o compilador rastreie as trocas de eixo e de slice.
  $: hasA2 = game !== null && game.d >= 3;
  $: hasA3 = game !== null && game.d === 4;
  $: a0 = game !== null ? axisOrder[0] : 0;
  $: a1 = game !== null ? axisOrder[1] : 1;
  $: a2 = hasA2 ? axisOrder[2] : 0;
  $: a3 = hasA3 ? axisOrder[3] : 0;
  // Por eixo CORE: null = direção normal; m = invertido (core = m - v).
  $: flipRev = game
    ? game.sizes.map((s, i) => (axisFlip[i] ? s - 1 : null))
    : [];
  $: sliceA2 = hasA2
    ? a2 === 0
      ? slice0
      : a2 === 1
        ? slice1
        : a2 === 2
          ? slice2
          : slice3
    : null;
  $: sliceA3 = hasA3
    ? a3 === 0
      ? slice0
      : a3 === 1
        ? slice1
        : a3 === 2
          ? slice2
          : slice3
    : null;
  $: isDefaultOrder = game !== null && axisOrder.every((v, i) => v === i);
  $: anyAxisFlip = axisFlip.some(Boolean);
  $: isDefaultAxes = isDefaultOrder && !anyAxisFlip;
  // Rótulo da barra do tabuleiro, montado como string única (evita o
  // trim de espaço adjacente a tag do compilador Svelte 5 — o "vertical· Y"
  // sem espaço). Eixo invertido ganha o marcador ⇋.
  $: axesLabel = [
    AXIS_LABELS[a0] + (axisFlip[a0] ? "⇋" : "") + " horizontal · " + AXIS_LABELS[a1] + (axisFlip[a1] ? "⇋" : "") + " vertical",
    hasA2 ? AXIS_LABELS[a2] + (axisFlip[a2] ? "⇋" : "") + " " + sliceA2 : null,
    hasA3 ? AXIS_LABELS[a3] + (axisFlip[a3] ? "⇋" : "") + " " + sliceA3 : null,
  ]
    .filter((p) => p !== null)
    .join(" · ");

  function cellParityAt(
    v0: number,
    v1: number,
    v2: number | null,
    v3: number | null,
    order: number[],
    flipRev: (number | null)[],
  ): number {
    const pos = cellCoordsAt(v0, v1, v2, v3, order, flipRev);
    let s = 0;
    for (let i = 0; i < pos.length; i++) s += pos[i];
    return s % 2;
  }

  function cellKeyAt(
    v0: number,
    v1: number,
    v2: number | null,
    v3: number | null,
    order: number[],
    flipRev: (number | null)[],
  ): string {
    return cellCoordsAt(v0, v1, v2, v3, order, flipRev).join("_");
  }

  // Etiqueta discreta de coordenada por célula (2/3/4 dígitos), na ordem
  // de exibição (horizontal, vertical, fatias).
  function cellCoordsLabel(
    v0: number,
    v1: number,
    v2: number | null,
    v3: number | null,
  ): string {
    const parts = [String(v0), String(v1)];
    if (v2 !== null) parts.push(String(v2));
    if (v3 !== null) parts.push(String(v3));
    return parts.join(", ");
  }

  /** Inverso do `cellCoordsAt`: posição em ORDEM DO CORE (eixo 0..d-1) →
   * coordenadas em ordem de EXIBIÇÃO (slot 0 = horizontal, 1 = vertical,
   * 2/3 = fatias), respeitando troca/inversão de eixos. O histórico
   * oficial (servidor) guarda as coordenadas core; a exibição no front as
   * transforma para casar com os labels das casas do tabuleiro. */
  function coreToDisplayPos(
    corePos: number[],
    order: number[],
    flipRev: (number | null)[],
  ): number[] {
    const disp: number[] = new Array(order.length).fill(0);
    for (let i = 0; i < order.length; i++) {
      const a = order[i];
      const m = flipRev[a];
      disp[i] = m === null ? corePos[a] : m - corePos[a];
    }
    return disp;
  }

  /** Coordenadas core em ordem de exibição, no mesmo formato dos labels
   * das casas ("3, 5" ou "1, 2, 0"). */
  function displayCoordsLabel(
    corePos: number[],
    order: number[],
    flipRev: (number | null)[],
  ): string {
    return coreToDisplayPos(corePos, order, flipRev).join(", ");
  }

  /** Chave de célula em ordem core ("3_5") → label em ordem de exibição. */
  function keyDisplayLabel(
    key: string,
    order: number[],
    flipRev: (number | null)[],
  ): string {
    return displayCoordsLabel(key.split("_").map(Number), order, flipRev);
  }

  function onExpandedCell(c0: number, c1: number, c2: number | null, c3: number | null): void {
    if (hasA2 && c2 !== null) onHiddenSliceChange(a2, c2);
    if (hasA3 && c3 !== null) onHiddenSliceChange(a3, c3);
    onCellClick(cellCoordsAt(c0, c1, c2, c3, axisOrder, flipRev));
  }

    function onBoardDown(e: PointerEvent): void {
    if (game == null) return;
    ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (ptrs.size === 1) {
      activePointer = e.pointerId;
      downSX = e.clientX;
      downSY = e.clientY;
      downPanX = panX;
      downPanY = panY;
      moved = false;
    } else {
      pinchBaseDist = pinchDist();
      pinchBaseZ = zoom;
      const m0 = pinchMid();
      if (m0 && pinchBaseDist > 0) {
        // Ponto do tabuleiro sob o meio dos dedos no início do gesto.
        pinchB0x = (m0.x - panX) / pinchBaseZ;
        pinchB0y = (m0.y - panY) / pinchBaseZ;
      }
      moved = false;
    }
  }

  function pinchDist(): number {
    const a = [...ptrs.values()];
    if (a.length < 2) return 0;
    const [p, q] = a;
    return Math.hypot(p.x - q.x, p.y - q.y);
  }

  function pinchMid(): { x: number; y: number } | null {
    if (ptrs.size < 2 || viewportEl == null) return null;
    const a = [...ptrs.values()];
    const r = viewportEl.getBoundingClientRect();
    return { x: (a[0].x + a[1].x) / 2 - r.left, y: (a[0].y + a[1].y) / 2 - r.top };
  }

  // Não permite panning no zoom de ajuste (tabuleiro inteiro visível, não-
  // expandido): evita mover o tabuleiro sem querer ao rolar a página. O
  // modo expandido sempre permite pan (a grade é grande). O botão de cadeado
  // (🔒) bloqueia o pan em qualquer modo.
  function panEnabled(): boolean {
    if (game == null) return false;
    if (panLocked) return false;
    if (expanded) return true;
    return !atFitZoom();
  }

  // Verifica se o zoom atual É o fit (o valor que fitAll usa). Nunca o
  // padrão fixo 1 — o fit pode ser ≠ 1 (boards não-quadrados).
  function atFitZoom(): boolean {
    if (fitZoomScale <= 0) return true;
    return Math.abs(zoom - fitZoomScale) / fitZoomScale < 0.02;
  }

  function setUserZoomed(): void {
    userZoomed = true;
  }

  function onBoardMove(e: PointerEvent): void {
    if (activePointer == null || game == null) return;
    if (ptrs.has(e.pointerId)) {
      ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY });
    }
    if (ptrs.size === 1) {
      const [id, p] = Array.from(ptrs.entries())[0];
      if (id !== activePointer) {
        // Segundo dedo solto: rebasa o drag no dedo que ficou.
        activePointer = id;
        downSX = p.x;
        downSY = p.y;
        downPanX = panX;
        downPanY = panY;
        moved = false;
      }
      if (!panEnabled()) return;
      const sx = e.clientX - downSX;
      const sy = e.clientY - downSY;
      if (!moved && Math.hypot(sx, sy) < 7) return;
      moved = true;
      panX = downPanX + sx;
      panY = downPanY + sy;
      clampPan();
    } else {
      if (pinchZoom()) moved = true;
    }
  }

  /**
   * Zoom por pinçamento: mantém o ponto do tabuleiro que estava sob o meio
   * dos dedos no início do gesto fixo sob o meio atual. A posição é derivada
   * do estado-base (idempotente: dois pointermove no mesmo frame não aplicam
   * o fator duas vezes). Retorna true se o estado mudou (para suprimir o click
   * que viria depois do gesto).
   */
  function pinchZoom(): boolean {
    if (ptrs.size < 2 || pinchBaseDist === 0 || pinchBaseZ === 0 || viewportEl == null) return false;
    const m = pinchMid();
    if (!m) return false;
    const d = pinchDist();
    if (d === 0) return false;
    userZoomed = true;
    // Aumentar os dedos (d cresce) aumenta o zoom.
    const z = clampZoom(pinchBaseZ * (d / pinchBaseDist));
    const newPanX = m.x - z * pinchB0x;
    const newPanY = m.y - z * pinchB0y;
    const changed = z !== zoom || newPanX !== panX || newPanY !== panY;
    zoom = z;
    panX = newPanX;
    panY = newPanY;
    clampPan();
    return changed;
  }

  function onBoardUp(e: PointerEvent): void {
    if (!ptrs.has(e.pointerId)) return;
    ptrs.delete(e.pointerId);
    if (ptrs.size === 0) {
      if (moved) suppressClick = true;
      activePointer = null;
      moved = false;
      pinchBaseDist = 0;
      pinchBaseZ = 0;
      pinchB0x = 0;
      pinchB0y = 0;
    }
  }

  function onBoardWheel(e: WheelEvent): void {
    e.preventDefault();
    e.stopPropagation();
    if (game == null || viewportEl == null) return;
    userZoomed = true;
    const r = viewportEl.getBoundingClientRect();
    const x = e.clientX - r.left;
    const y = e.clientY - r.top;
    const factor = e.deltaY < 0 ? 1.12 : 1 / 1.12;
    const oldZ = zoom;
    const z = clampZoom(oldZ * factor);
    const nx = (x - panX) / oldZ;
    const ny = (y - panY) / oldZ;
    zoom = z;
    panX = x - nx * z;
    panY = y - ny * z;
    clampPan();
  }

  // Fatia do eixo oculto (eixo no espaço do core, 0..3).
  function onHiddenSliceChange(axis: number, v: number): void {
    if (game === null) return;
    const max = game.sizes[axis] - 1;
    const n = Math.max(0, Math.min(Math.round(v), max));
    if (axis === 0) slice0 = n;
    else if (axis === 1) slice1 = n;
    else if (axis === 2) slice2 = n;
    else slice3 = n;
  }

  // ---------- Troca de eixos (visual, por cliente, salvo por jogo) ----------
  function defaultAxisOrder(d: number): number[] {
    const o: number[] = [];
    for (let i = 0; i < d; i++) o.push(i);
    return o;
  }

  function defaultAxisFlip(d: number): boolean[] {
    return new Array(d).fill(false);
  }

  function axesStorageKey(id: string): string {
    return `xadrez-axes-${id}`;
  }

  type SavedAxes = { order: number[]; flip: boolean[] };

  function loadAxes(id: string, d: number, classicView = false): SavedAxes {
    const def: SavedAxes = { order: defaultAxisOrder(d), flip: defaultAxisFlip(d) };
    try {
      const raw = localStorage.getItem(axesStorageKey(id));
      if (!raw) {
        if (!classicView) return def;
        const classic = { order: [1, 0], flip: [true, false] };
        localStorage.setItem(axesStorageKey(id), JSON.stringify(classic));
        return classic;
      }
      const parsed: unknown = JSON.parse(raw);
      // Formato antigo = array solto (só order); atual = {order, flip}.
      const obj =
        typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)
          ? (parsed as SavedAxes)
          : null;
      const orderRaw: unknown = Array.isArray(parsed) ? parsed : obj ? obj.order : null;
      if (!Array.isArray(orderRaw) || orderRaw.length !== d) return def;
      if (!orderRaw.every((v) => typeof v === "number" && Number.isInteger(v) && v >= 0 && v < d)) return def;
      if (new Set(orderRaw).size !== d) return def;
      const flipRaw: unknown = obj ? obj.flip : null;
      const flipOk =
        Array.isArray(flipRaw) &&
        flipRaw.length === d &&
        flipRaw.every((v) => typeof v === "boolean");
      return { order: orderRaw, flip: flipOk ? (flipRaw as boolean[]) : defaultAxisFlip(d) };
    } catch {
      return def;
    }
  }

  function saveAxes(): void {
    if (game === null) return;
    localStorage.setItem(axesStorageKey(game.id), JSON.stringify({ order: axisOrder, flip: axisFlip }));
  }

  function swapAxes(a: number, b: number): void {
    const p = axisOrder.indexOf(a);
    const q = axisOrder.indexOf(b);
    if (p === -1 || q === -1) return;
    const next = [...axisOrder];
    [next[p], next[q]] = [next[q], next[p]];
    axisOrder = next;
    swapSel = null;
    saveAxes();
    if (expanded) requestAnimationFrame(() => fitAll());
  }

  function resetAxes(): void {
    if (game === null) return;
    axisOrder = defaultAxisOrder(game.d);
    axisFlip = defaultAxisFlip(game.d);
    swapSel = null;
    saveAxes();
    if (expanded) requestAnimationFrame(() => fitAll());
  }

  function toggleAxisFlip(a: number): void {
    if (game === null) return;
    const next = [...axisFlip];
    next[a] = !next[a];
    axisFlip = next;
    saveAxes();
  }

  // Rotação de 90° no sentido horário (2D): trocar os dois eixos +
  // inverter o eixo que sai do slot horizontal (equivale a rotacionar a
  // imagem do tabuleiro 90°; com a inversão por eixo, as 8 orientações
  // quadradas ficam alcançáveis).
  function rotate90(): void {
    if (game === null || game.d !== 2) return;
    const [a0, a1] = axisOrder;
    const next = [...axisFlip];
    next[a1] = !next[a1];
    axisOrder = [a1, a0];
    axisFlip = next;
    saveAxes();
    if (expanded) requestAnimationFrame(() => fitAll());
  }

  function pickSwapAxis(a: number): void {
    if (swapSel === null) {
      swapSel = a;
      return;
    }
    if (swapSel === a) {
      swapSel = null;
      return;
    }
    swapAxes(swapSel, a);
  }

  function onAxisPanelToggle(): void {
    axisPanelOpen = !axisPanelOpen;
    swapSel = null;
  }

  // Fecha o painel: clique fora ou Esc (padrão dos menus do projeto).
  function onAxisDocClick(e: MouseEvent): void {
    const t = e.target as Node;
    if (axisSwapEl && axisSwapEl.contains(t)) return;
    axisPanelOpen = false;
    swapSel = null;
  }
  function onAxisDocKeydown(e: KeyboardEvent): void {
    if (e.key === "Escape") {
      axisPanelOpen = false;
      swapSel = null;
    }
  }
  // Mantém o painel de troca de eixos dentro da janela (desktop e mobile):
  // o painel é centrado no botão ⇄ e pode sair pelo lado esquerdo (retrato)
  // ou ficar cortado pela base. Recentraliza com translateX/bottom por JS.
  function clampAxisPopover(): void {
    const pop = axisSwapEl?.querySelector<HTMLElement>(".axis-swap-pop");
    if (!pop) return;
    const margin = 8;
    const r = pop.getBoundingClientRect();
    const dx =
      r.left < margin ? margin - r.left : r.right > window.innerWidth - margin ? window.innerWidth - margin - r.right : 0;
    pop.style.transform = dx !== 0 ? `translateX(calc(-50% + ${dx}px))` : "";
    const below = r.bottom > window.innerHeight - margin;
    if (below) {
      pop.style.top = "auto";
      pop.style.bottom = "calc(100% + 6px)";
    } else {
      pop.style.top = "calc(100% + 6px)";
      pop.style.bottom = "auto";
    }
  }
  $: if (axisPanelOpen) void tick().then(clampAxisPopover);

  let axisDocBound = false;
  $: {
    if (axisPanelOpen && !axisDocBound) {
      document.addEventListener("click", onAxisDocClick);
      document.addEventListener("keydown", onAxisDocKeydown);
      axisDocBound = true;
    } else if (!axisPanelOpen && axisDocBound) {
      document.removeEventListener("click", onAxisDocClick);
      document.removeEventListener("keydown", onAxisDocKeydown);
      axisDocBound = false;
    }
  }


  // ─── Simulação de jogadas ───
  function startSimulation(): void {
    if (!game || game.status !== "active") return;
    simBaseHistoryLength = game.history.length;
    sim = createSimulation({
      snapshot: game.board as unknown as import("@core").BoardSnapshot,
      rules: game.rules,
      scores: game.scores,
      eliminated: game.eliminated,
      scoreLog: game.scoreLog,
      history: game.history,
      lastMover: game.lastMover,
      gameId: game.id,
    });
    replayPosition = null;
    selected = null;
    legal = new Set();
    pendingAction = null;
    promoChoice = null;
    promoChoiceKey = null;
    message = "Simulação: escolha qualquer peça e faça jogadas — nada do jogo real muda.";
    error = "";
  }

  function exitSimulation(): void {
    sim = null;
    simBaseHistoryLength = 0;
    selected = null;
    legal = new Set();
    pendingAction = null;
    promoChoice = null;
    promoChoiceKey = null;
    replayPosition = null;
    error = "";
    message = "Simulação encerrada — o jogo real está inalterado.";
  }

  async function doSimMove(from: string, to: string, promotionKind?: string, duckTo?: string): Promise<void> {
    if (!sim || loading) return;
    loading = true;
    error = "";
    try {
      const fromPos = from.split("_").map(Number);
      const toPos = to.split("_").map(Number);
      const outcome = simulateMove(
        sim,
        fromPos,
        toPos,
        promotionKind as import("@core").PieceKind | undefined,
        duckTo?.split("_").map(Number)
      );
      if (!outcome.ok) {
        error = outcome.error ?? "Jogada ilegal.";
        selected = null;
        legal = new Set();
        pendingAction = null;
        return;
      }
      // Reassign (novo objeto) — força o re-render (a Board mutada não é rastreável).
      sim = { ...sim };
      selected = null;
      legal = new Set();
      if (theme.settings.moveSound) playPlaceSound();
      if (sim.result) {
        message = `Simulação: jogo simulado terminou — ${resultLabelSim(sim.result)}`;
      } else {
        message = `Simulação: ${resultShortSim(sim.history)}`;
      }
    } finally {
      loading = false;
    }
  }

  // Rótulo do resultado da simulação (espelha resultLabel, sem jogo real).
  function resultLabelSim(r: import("@core").GameResult): string {
    return resultLabel({ ...game, result: r } as GameSummary);
  }
  function resultShortSim(history: import("@core").HistoryEntry[]): string {
    const moves = history.filter((e): e is HistoryMoveEntry => e.type === "move");
    const m = moves[moves.length - 1];
    if (!m) return "jogada simulada";
    return `#${m.n} ${pieceLabel(m.piece)} ${displayCoordsLabel(m.from, axisOrder, flipRev)} → ${displayCoordsLabel(m.to, axisOrder, flipRev)}. Vez de ${playerNameFor(game, viewCurrentPlayer)}.`;
  }

  async function confirmPendingAction(): Promise<void> {
    if (!pendingAction || !game || loading || (duckPlacement && !pendingAction.duckTo)) return;
    const p = pendingAction;
    const promo = pendingPromo ? (promoChoice ?? undefined) : undefined;
    error = "";
    if (sim) await doSimMove(p.from, p.to, promo, p.duckTo);
    else await doMove(p.from, p.to, promo, p.duckTo);
    if (!error) pendingAction = null;
  }

  function cancelPendingAction(): void {
    pendingAction = null;
  }

  function choosePromotion(kind: string): void {
    promoChoice = kind;
    if (promoteOnChoice) void confirmPendingAction();
  }

  /** Deixa a barra de confirmação (abaixo do tabuleiro) visível quando a
   * jogada é montada; não rola se ela já está na tela. Em telas pequenas a
   * appbar fixa cobre o rodapé — desconta a altura dela, mais ~64px da barra
   * de navegação inferior do navegador mobile (quando visível), pra o botão
   * ficar acima dela sem rolagem extra. */
  function revealConfirmBar(): void {
    // rAF: mede o retângulo da barra depois do update do DOM (o conteúdo da
    // barra muda de tamanho quando a jogada é montada — medir antes dá
    // delta errado).
    requestAnimationFrame(() => {
      if (confirmBarEl == null) return;
      const r = confirmBarEl.getBoundingClientRect();
      const bottomReserve = window.matchMedia("(max-width: 767px)").matches ? 56 + 64 : 0;
      const visibleBottom = window.innerHeight - bottomReserve;
      if (r.bottom > visibleBottom || r.top < 0) {
        window.scrollBy({ top: r.bottom - visibleBottom + 8, behavior: "smooth" });
      }
    });
  }
  $: if (pendingAction != null) revealConfirmBar();

  let refreshTimer: ReturnType<typeof setInterval> | null = null;

  // WebSocket: quando a conexão está aberta, as atualizações chegam por
  // push (nearly instant) e o polling é desligado. Só usamos o polling como
  // fallback (conexão caída/indisponível).
  let wsStatus: WsStatus = "connecting";
  $: wsLive = wsStatus === "live";

  // Intervalo de atualização da tela (fallback): mínimo entre a configuração
  // pessoal e o padrão com base no relógio do jogo aberto (ver poll.ts).
  // Restart do timer quando o valor efetivo muda.
  $: pollEffectiveMs = effectivePollMs(
    theme.settings.pollIntervalMs,
    game ? game.time.control : null
  );
  let appForeground = true;
  $: if (appForeground && !wsLive) startRefresh(pollEffectiveMs);
  else stopRefresh();

  const statusLabel = (s: Status): string =>
    s === "pre" ? "não iniciado" : s === "active" ? "em andamento" : "finalizado";

  // Nome exibido do jogador em um slot (ou rótulo do slot).
  function playerNameFor(g: GameSummary | null, i: number): string {
    const name = g?.players.find((x) => x.id === i)?.name ?? `J${i + 1}`;
    return g?.teams ? `${name} · T${g.teams[i] + 1}` : name;
  }

  function winnerName(g: GameSummary, i: number): string {
    const name = (p: PlayerInfo) => p.reserveTakenOver
      ? p.userId ? `Bot reserva de ${p.name}` : "Bot reserva"
      : p.name;
    if (!g.teams) return g.players[i] ? name(g.players[i]) : playerNameFor(g, i);
    const team = g.teams[i];
    const members = g.players.filter(p => g.teams?.[p.id] === team).map(name);
    return `Time ${team + 1} (${members.join(", ")})`;
  }

  // Editor de plano de promoção (um slot por vez; só o criador edita).
  let promoSlot = 0;
  let promoAxis = "0";
  let promoValue = "0";
  let basicPromotionId = "";
  $: basicPromotionChoices = basicPre && game && openPlayerCard !== null
    ? promotionChoices(game, openPlayerCard, axisOrder, flipRev)
    : [];

  function promotionLineLabel(
    plane: PromotionPlane,
    order: number[],
    flips: (number | null)[],
  ): string {
    const slot = order.indexOf(plane.axis);
    const label = ["Coluna", "Linha", "Fatia", "Camada"][slot] ?? "Coordenada";
    const flip = flips[plane.axis];
    const value = flip == null ? plane.value : flip - plane.value;
    return `${label} ${value}`;
  }

  function promotionChoices(g: GameDetail, player: number, order: number[], flips: (number | null)[]) {
    const blocked = g.sizes.map(() => new Set<number>());
    for (const [key, piece] of Object.entries(g.board.cells)) {
      if (piece.kind !== "pawn" || piece.player !== player) continue;
      key.split("_").forEach((value, axis) => blocked[axis].add(Number(value)));
    }
    return order.flatMap((axis) => range(g.sizes[axis]).map((index) => {
      const flip = flips[axis];
      const value = flip == null ? index : flip - index;
      return {
        id: `${axis}:${value}`,
        label: promotionLineLabel({ axis, value }, order, flips),
        disabled: blocked[axis].has(value),
      };
    }));
  }
  // Editor de opções de promoção (quais peças o peão pode se tornar).
  // Set de kinds = escolha pendente; novo a cada toggle (reatividade legacy).
  let promoOpts: Set<string> = new Set();
  let helpJogadores = false;
  let helpTurno = false;
  let helpPromocao = false;

  // Convidado (mesmo aparelho): slot com o formulário de convite aberto +
  // nome digitado (criador, pre).
  let guestSlot: number | null = null;
  let guestName = "";
  let guestBotLevel: BotLevel | null = null;
  let guestBotSeconds: number | undefined;
  let guestBotStyle: BotStyle = "equilibrado";
  let guestBotNodes: StrategistNodeLimit | null = null;

  type AppearanceEdit = { color?: string | null; outline?: string | null };
  // Só os campos editados ficam no rascunho. Atualizações ao vivo chegam normalmente aos demais.
  let appearanceEdits: Partial<Record<number, AppearanceEdit>> = {};
  let colorEdits: (string | null)[] = [];
  let outlineEdits: (string | null)[] = [];
  let syncedGameId: string | null = null;
  // Card do jogador expandido (criador): promo + cor, um de cada vez.
  let openPlayerCard: number | null = null;
  // Controle de tempo em edição (criador, pre): inicializa ao abrir o jogo
  // (mesmo padrão do colorEdits — não re-sincroniza a cada polling de 5s).
  let timeControlEdit: TimeControl = { kind: "none" };
  $: timeDirty = !!game && JSON.stringify(timeControlEdit) !== JSON.stringify(game.time.control);
  // Regras em edição (criador, pre): mesmo padrão — só re-sincroniza quando
  // muda de jogo, não a cada polling de 5s.
  let rulesEdit: GameRules = defaultRules();
  let historyOpen = true;
  // Quantidade de jogadas exibidas. null acompanha a posição ao vivo.
  // Assim uma jogada recebida por WebSocket não desloca a posição em revisão.
  let replayPosition: number | null = null;
  $: replayStep = replayPosition === null ? 0 : Math.max(0, replayMoves.length - replayPosition);
  // Chat por jogo: mensagens + bans vêm do servidor (polling de 5s +
  // atualização imediata após ação local). O switch "esconder expectadores"
  // é preferência local (localStorage). Declarado ANTES do bloco $: abaixo
  // (que o reseta ao trocar de jogo) por causa do TDZ no init.
  let chatMessages: ChatMessage[] = [];
  let chatBans: string[] = [];
  let chatText = "";
  let chatSending = false;
  let chatOpen = true;
  let chatListEl: HTMLDivElement | null = null;
  let chatHideSpec = localStorage.getItem(CHAT_HIDE_KEY) === "1";
  function setChatHideSpec(v: boolean): void {
    chatHideSpec = v;
    localStorage.setItem(CHAT_HIDE_KEY, v ? "1" : "0");
  }

  // Convites (só em pre; criador convida usuários cadastrados p/ um slot
  // vazio). O estado é por jogo: re-sincroniza só ao abrir um jogo diferente.
  let myInvitations: MyInvitation[] = [];
  let invitationRequest = 0;
  let invitationsOwner = "";
  let notifiedInvitations = new Set<string>();
  let invitationAlert = "";
  let invitationPermission = typeof Notification === "undefined" ? "unsupported" : Notification.permission;
  let gameInvites: GameInvite[] = [];
  let usersCache: UserSummary[] = [];
  let inviteUserId = "";
  let inviteSlot: number | null = null;

  $: {
    if (game) {
      if (game.id !== syncedGameId) {
        syncedGameId = game.id;
        appearanceEdits = {};
        timeControlEdit = game.time.control;
        scheduleEdit = localDateInput(game.scheduledAt);
        rulesEdit = game.rules;
        openPlayerCard = null;
        historyOpen = true;
        panelView = "history";
        drawerOpen = false;
        replayPosition = null;
        // Convites: zera e recarrega ao abrir um jogo (o polling de refreshGame
        // recarrega depois).
        inviteUserId = "";
        inviteSlot = null;
        gameInvites = [];
        void refreshGameInvites();
        void refreshInviteCandidates();
        // Simulação: sai ao trocar de jogo (sim é local ao jogo aberto).
        sim = null;
        simBaseHistoryLength = 0;
        // Chat: estado por jogo — zera e busca ao abrir um jogo diferente
        // (o polling de 5s mantém atualizado; não re-sincroniza a cada poll).
        chatMessages = [];
        chatBans = [];
        chatText = "";
        void refreshChat();
        const savedAxes = loadAxes(game.id, game.d, !advancedMode && game.d === 2 && game.numPlayers === 2);
        axisOrder = savedAxes.order;
        axisFlip = savedAxes.flip;
        axisPanelOpen = false;
        swapSel = null;
      }
    } else {
      syncedGameId = null;
      sim = null;
      simBaseHistoryLength = 0;
      inviteUserId = "";
      inviteSlot = null;
      gameInvites = [];
      usersCache = [];
    }
  }

  // ---------- Replay do histórico (somente visual, só no front) ----------
  // Entradas de jogada do histórico (o evento final de resultado não é jogada).
  $: replayMoves = game
    ? game.history.filter((e): e is HistoryMoveEntry => e.type === "move")
    : [];
  let soundGameId: string | undefined;
  let soundedMoveCount = 0;
  $: playLiveMoveSounds(game?.id, replayMoves.length, theme.settings.moveSound);

  function playLiveMoveSounds(id: string | undefined, count: number, enabled: boolean): void {
    if (id !== soundGameId) {
      soundGameId = id;
      soundedMoveCount = count;
      return;
    }
    if (count <= soundedMoveCount) return;
    if (enabled) {
      for (let i = soundedMoveCount; i < count; i++) playPlaceSound((i - soundedMoveCount) * 0.12);
    }
    soundedMoveCount = count;
  }
  // Slots vazios do jogo atual (criador, pre) — alvo dos convites.
  function emptySlotsOf(g: GameDetail | null): number[] {
    if (!g || g.status !== "pre") return [];
    return g.players.filter((p) => !p.registered && !p.reserved).map((p) => p.id);
  }

  // Usuários convidáveis: cadastrados, não o criador, não já inscritos, não já convidados.
  function inviteCandidatesFor(
    g: GameDetail | null,
    u: User | null,
    cache: UserSummary[],
    invites: GameInvite[]
  ): UserSummary[] {
    if (!g || !u) return [];
    if (u.id !== g.creator.id && !isAdmin(u)) return [];
    if (g.status !== "pre") return [];
    return cache.filter((x) => {
      if (x.id === g.creator.id) return false;
      if (g.players.some((p) => p.userId === x.id && p.guestName === null)) return false;
      if (invites.some((i) => i.userId === x.id)) return false;
      return true;
    });
  }

  $: emptySlots = emptySlotsOf(game);
  $: effectiveInviteSlot =
    inviteSlot !== null && emptySlots.includes(inviteSlot)
      ? inviteSlot
      : emptySlots[0] ?? null;
  $: inviteCandidates = inviteCandidatesFor(game, user, usersCache, gameInvites);

  // Posição exibida no tabuleiro: `replayStep = 0` → tabuleiro ao vivo (mesma
  // referência); senão, as últimas `replayStep` jogadas são desfeitas: a peça
  // volta à origem (vira peão se a jogada tinha promoção) e a capturada é
  // restaurada junto com as peças retiradas na resolução dos turnos.
  $: displayCells = (() => {
    if (!game) return {} as Record<string, { kind: string; player: number }>;
    if (duckPlacement && pendingAction && viewCells) {
      const { move } = duckPlacement;
      const out = { ...viewCells };
      const moved = out[pendingAction.from];
      delete out[pendingAction.from];
      out[pendingAction.to] = pendingPromo && promoChoice ? { ...moved, kind: promoChoice } : moved;
      if (move.enPassant) delete out[move.enPassant.capturedAt.join("_")];
      if (move.castling) {
        const rookFrom = move.castling.rookFrom.join("_");
        out[move.castling.rookTo.join("_")] = out[rookFrom];
        delete out[rookFrom];
      }
      if (pendingAction.duckTo) {
        const previous = Object.keys(out).find((key) => out[key].kind === "duck");
        if (previous) delete out[previous];
        out[pendingAction.duckTo] = { kind: "duck", player: -1 };
      }
      return out;
    }
    if (sim) return viewCells ?? {};
    const s = Math.min(replayStep, replayMoves.length);
    if (s === 0) return game.board.cells;
    const out: Record<string, { kind: string; player: number }> = {
      ...game.board.cells,
    };
    const restoreRemoved = (pieces: HistoryMoveEntry["removedPieces"]) => {
      for (const { position, kind, player } of pieces ?? []) {
        out[position.join("_")] = { kind, player };
      }
    };
    let i = replayMoves.length - 1;
    const targetMove = i - s;
    for (let h = game.history.length - 1; h >= 0; h--) {
      const m = game.history[h];
      if (m.type === "flag") restoreRemoved(m.removedPieces);
      if (m.type !== "move") continue;
      if (i === targetMove) break;
      restoreRemoved(m.removedPieces);
      if (m.duck) {
        delete out[m.duck.to.join("_")];
        if (m.duck.from) out[m.duck.from.join("_")] = { kind: "duck", player: -1 };
      }
      const fromKey = m.from.join("_");
      const toKey = m.to.join("_");
      const moved = out[toKey];
      delete out[toKey];
      out[fromKey] = {
        kind: m.promoted ? "pawn" : (moved?.kind ?? m.piece),
        player: m.player,
      };
      if (m.captured) {
        // En passant: o peão capturado volta à casa capturada (NÃO a
        // casa de destino, que ficou vazia).
        const capturedKey = m.capturedAt ? m.capturedAt.join("_") : toKey;
        out[capturedKey] = {
          kind: m.captured,
          player: m.capturedPlayer ?? (m.captured === "king" ? m.checkmate : null) ??
            captureOwnerAt(replayMoves, i, game.board.turnOrder),
        };
      }
      if (m.castling) {
        // Roque: a torre volta à sua casa de origem.
        delete out[m.castling.rookTo.join("_")];
        out[m.castling.rookFrom.join("_")] = {
          kind: "rook",
          player: m.player,
        };
      }
      i--;
    }
    return out;
  })();
  // Jogadas visíveis na posição exibida (rótulo "jogada k de H").
  $: replayShown = replayMoves.length - Math.min(replayStep, replayMoves.length);

  function setReplayStep(step: number): void {
    if (sim || loading || step === replayStep || step < 0 || step > replayMoves.length) return;
    replayPosition = step === 0 ? null : replayMoves.length - step;
    selected = null;
    legal = new Set();
    pendingAction = null;
    if (theme.settings.moveSound) playPlaceSound();
  }

  function openReplayMove(entry: HistoryMoveEntry): void {
    const index = replayMoves.indexOf(entry);
    if (index < 0) return;
    setReplayStep(replayMoves.length - index - 1);
    drawerOpen = false;
  }

  // userId → slot (primeiro slot do usuário): mensagem de jogador?
  // cor da casa do nome? Derivados p/ o template (legacy mode: leitura
  // dentro de função chamada no template não é rastreada).
  $: chatPlayerSlot = (() => {
    const m = new Map<string, number>();
    if (game) {
      for (const p of game.players) {
        if (p.userId && !m.has(p.userId)) m.set(p.userId, p.id);
      }
    }
    return m;
  })();
  $: chatBannedSet = new Set(chatBans);
  $: chatBannedMe = user !== null && chatBannedSet.has(user.id);
  $: chatItems = (() => {
    const out: { m: ChatMessage; isPlayer: boolean; nameStyle: string }[] = [];
    if (!game) return out;
    for (const m of chatMessages) {
      const slot = chatPlayerSlot.get(m.userId);
      if (chatHideSpec && slot === undefined) continue;
      out.push({
        m,
        isPlayer: slot !== undefined,
        nameStyle:
          slot !== undefined
            ? "color: " + playerColor(game.id, slot, game.playerColors)
            : "",
      });
    }
    return out;
  })();
  $: chatItemCount = chatItems.length;
  $: if (chatListEl && chatItemCount > 0) {
    const list = chatListEl;
    requestAnimationFrame(() => { list.scrollTop = list.scrollHeight; });
  }

  // Casas com rei em xeque (para anel vermelho). Reavaliado a cada polling;
  // oculto em replay (o estado de xeque exibido é o do jogo ao vivo, não o
  // da posição passada).
  $: checkCells = (() => {
    const out = new Set<string>();
    if (sim) {
      for (const [k, c] of Object.entries(viewCells ?? {})) {
        if (c.kind === "king" && viewInCheck.includes(c.player)) out.add(k);
      }
      return out;
    }
    if (
      game &&
      game.status === "active" &&
      replayStep === 0 &&
      game.inCheck.length > 0
    ) {
      for (const [k, c] of Object.entries(game.board.cells)) {
        if (c.kind === "king" && game.inCheck.includes(c.player)) out.add(k);
      }
    }
    return out;
  })();
  // Jogadores com rei no tabuleiro (faixa de pontuação: "sem rei").
  $: playersWithKing = (() => {
    const out = new Set<number>();
    if (sim) {
      for (const c of Object.values(viewCells ?? {})) {
        if (c.kind === "king") out.add(c.player);
      }
      return out;
    }
    if (game) {
      for (const c of Object.values(game.board.cells)) {
        if (c.kind === "king") out.add(c.player);
      }
    }
    return out;
  })();

  // Relógio ao vivo: tick adaptativo — 1s se qualquer relógio (não-flagged)
  // tiver < 1h restante, senão 1min. Relógio com < 30s ganha destaque (low).
  const CLOCK_FAST_MS = 3600 * 1000; // abaixo disso → tick de 1s
  const CLOCK_LOW_MS = 30 * 1000; // abaixo disso → destaque
  let nowTick = 0;
  let nowTimer: ReturnType<typeof setInterval> | null = null;
  let appliedClockIntervalMs = 0;
  $: clockIntervalMs = (() => {
    if (!appForeground || game === null || game.status !== "active" || game.waitingForEntry || game.time.control.kind === "none") return 0;
    if (game.time.control.dailyPause) return 1000;
    let min = Infinity;
    for (const pid of game.turnOrder) {
      if (game.time.flagged[pid] || ((game.duckChess || game.teams) && game.eliminated.includes(pid))) continue;
      // Date.now() (não nowTick) para não criar ciclo: nowTick é escrito pelo timer
      // que depende deste valor; o derived reavalia a cada polling (5s) via `game`.
      const ms = displayMs(game.time, pid, game.board.currentPlayer, Date.now(), game.duckChess || game.teams ? game.eliminated : undefined);
      if (ms < min) min = ms;
    }
    if (min === Infinity) return 0;
    return min < CLOCK_FAST_MS ? 1000 : 60000;
  })();
  $: if (clockIntervalMs !== appliedClockIntervalMs) {
    if (nowTimer !== null) {
      clearInterval(nowTimer);
      nowTimer = null;
    }
    appliedClockIntervalMs = clockIntervalMs;
    if (clockIntervalMs > 0) {
      nowTick = Date.now();
      nowTimer = setInterval(() => {
        nowTick = Date.now();
      }, clockIntervalMs);
    }
  }
  // Diferença de relógio (servidor − client), calibrada a cada resposta que
  // traz `time.serverNow` (polling/ação). O display usa `now` = relógio local
  // + offset → anda certo mesmo com relógios diferentes (ex.: celular com o
  // relógio desincronizado do servidor — sem isso, `now - updatedAt` fica
  // negativo e o relógio só muda ao fim de cada jogada).
  let serverClockOffset = 0;
  $: if (game !== null && typeof game.time.serverNow === "number") {
    serverClockOffset = game.time.serverNow - Date.now();
  }
  // "Agora" no relógio do servidor, atualizado a cada tick do cliente.
  $: serverNowTick = game?.waitingForEntry ? game.time.updatedAt : nowTick + serverClockOffset;
  $: dailyClockPaused = game?.status === "active" && isClockPaused(game.time.control, serverNowTick);
  // Relógios com < 30s restantes (destaque na faixa de relógios).
  $: clockLowSet = (() => {
    const out = new Set<number>();
    if (!dailyClockPaused && game !== null && game.status === "active" && game.time.control.kind !== "none") {
      for (const pid of game.turnOrder) {
        if (!game.time.flagged[pid] && (!(game.duckChess || game.teams) || !game.eliminated.includes(pid)) && displayMs(game.time, pid, game.board.currentPlayer, serverNowTick, game.duckChess || game.teams ? game.eliminated : undefined) < CLOCK_LOW_MS) out.add(pid);
      }
    }
    return out;
  })();
  $: colorChanges = game?.turnOrder.flatMap((slot) => {
    const draft = appearanceEdits[slot];
    if (!draft) return [];
    const edit: AppearanceEdit = {};
    if (draft.color !== undefined && draft.color !== (game?.playerColors[slot] ?? null)) edit.color = draft.color;
    if (draft.outline !== undefined && draft.outline !== (game?.playerOutlineColors?.[slot] ?? null)) edit.outline = draft.outline;
    return Object.keys(edit).length ? [{ slot, ...edit }] : [];
  }) ?? [];
  $: {
    const slots = game?.numPlayers ?? 0;
    colorEdits = Array.from({ length: slots }, (_, slot) => {
      const edited = appearanceEdits[slot]?.color;
      return edited === undefined ? game?.playerColors[slot] ?? null : edited;
    });
    outlineEdits = Array.from({ length: slots }, (_, slot) => {
      const edited = appearanceEdits[slot]?.outline;
      return edited === undefined ? game?.playerOutlineColors?.[slot] ?? null : edited;
    });
  }
  $: colorSlots =
    game !== null
      ? game.turnOrder.map((pid) => ({ id: pid, name: playerNameFor(game, pid) }))
      : [];

  function editAppearance(slot: number, field: keyof AppearanceEdit, value: string | null): void {
    appearanceEdits = { ...appearanceEdits, [slot]: { ...appearanceEdits[slot], [field]: value } };
  }

  function togglePlayerCard(pid: number): void {
    openPlayerCard = openPlayerCard === pid ? null : pid;
    if (openPlayerCard !== null) loadPromoForSlot(openPlayerCard);
  }

  function loadPromoForSlot(i: number): void {
    if (!game || i >= game.promotions.length) return;
    promoSlot = i;
    const p = game.promotions[i];
    basicPromotionId = p ? `${p.axis}:${p.value}` : "";
    promoAxis = p ? String(p.axis) : "0";
    promoValue = p ? String(p.value) : "0";
    const opts = game.promotionOptions?.[i];
    promoOpts = new Set(opts && opts.length > 0
      ? opts
      : kindPromoOptionsFor(game.d).filter((kind) => (DEFAULT_PROMOTION_OPTIONS as readonly string[]).includes(kind)));
    promotionSearch = "";
  }

  /** Kinds promovíveis nesta dimensão (unicórnio ≥3D, balão só 4D). */
  function kindPromoOptionsFor(d: number): string[] {
    return kindOptionsFor(d)
      .filter((k) => (PROMOTION_KINDS as readonly string[]).includes(k.kind))
      .map((k) => k.kind);
  }

  function togglePromoOpt(kind: string): void {
    const next = new Set(promoOpts);
    if (next.has(kind)) next.delete(kind);
    else next.add(kind);
    promoOpts = next;
  }

  // Dirty: escolha atual ≠ opções salvas do slot aberto (compara conteúdo).
  $: promoOptionsDirty = (() => {
    if (!game || openPlayerCard === null) return false;
    const cur = game.promotionOptions?.[openPlayerCard] ?? [];
    if (cur.length !== promoOpts.size) return true;
    for (const k of promoOpts) if (!cur.includes(k)) return true;
    return false;
  })();

  async function savePromotionOptions(): Promise<void> {
    if (!game) return;
    if (promoOpts.size === 0) {
      error = "Escolha pelo menos 1 peça de promoção.";
      return;
    }
    loading = true;
    error = "";
    try {
      const g = await post<GameDetail>(`/games/${game.id}/promotionOptions`, {
        slot: promoSlot,
        options: [...promoOpts],
      });
      game = g;
      message = `Peças de promoção salvas para ${playerNameFor(g, promoSlot)}.`;
    } catch (e) {
      error = e instanceof Error ? e.message : "erro";
    } finally {
      loading = false;
    }
  }

  async function savePromotion(useBasic = false): Promise<void> {
    if (!game) return;
    const axis = parseInt(promoAxis, 10);
    const value = parseInt(promoValue, 10);
    if (
      Number.isNaN(axis) ||
      Number.isNaN(value) ||
      axis < 0 ||
      axis >= game.d ||
      value < 0 ||
      value >= game.sizes[axis]
    ) {
      error = "Plano inválido: eixo em [0, d-1] e valor em [0, tamanho-1].";
      return;
    }
    loading = true;
    error = "";
    try {
      const g = await post<GameDetail>(`/games/${game.id}/promotion`, {
        slot: promoSlot,
        promotion: { axis, value },
      });
      game = g;
      message = `Promoção definida para ${playerNameFor(g, promoSlot)}.`;
      if (useBasic) openPlayerCard = null;
    } catch (e) {
      error = e instanceof Error ? e.message : "erro";
    } finally {
      loading = false;
    }
  }

  // Salva os campos editados por slot, em pre e em ativo.
  async function savePlayerColors(): Promise<void> {
    if (!game || !colorChanges.length) return;
    const gameId = game.id;
    loading = true;
    error = "";
    try {
      const g = await post<GameDetail>(`/games/${gameId}/playerColors`, { edits: colorChanges });
      if (game?.id === gameId) {
        if (g.history.length >= game.history.length && g.lastUpdatedAt >= game.lastUpdatedAt) {
          game = g;
        } else {
          void refreshGame();
        }
        appearanceEdits = {};
        message = "Cores dos jogadores salvas.";
      }
    } catch (e) {
      error = e instanceof Error ? e.message : "erro";
    } finally {
      loading = false;
    }
  }

  // Inscreve o usuário autenticado no slot (o criador pode se inscrever).
  async function registerSlot(i: number): Promise<void> {
    if (!game) return;
    loading = true;
    error = "";
    try {
      const g = await post<GameDetail>(`/games/${game.id}/register`, { slot: i });
      game = g;
      selected = null;
      legal = new Set();
      message = `Inscrito no slot ${i + 1}!`;
      if (promoSlot === i) loadPromoForSlot(i);
    } catch (e) {
      error = e instanceof Error ? e.message : "erro";
    } finally {
      loading = false;
    }
  }

  // Libera o slot do usuário autenticado.
  async function unregisterSelf(): Promise<void> {
    if (!game) return;
    if (!confirm("Sair do slot? Ele ficará vazio e outro jogador pode se inscrever.")) return;
    loading = true;
    error = "";
    try {
      const g = await post<GameDetail>(`/games/${game.id}/unregister`);
      game = g;
      selected = null;
      legal = new Set();
      message = "Desinscrito do jogo.";
    } catch (e) {
      error = e instanceof Error ? e.message : "erro";
    } finally {
      loading = false;
    }
  }

  // Inscreve um co-jogador SEM conta no slot (dono: criador ou jogador
  // inscrito, pre). Ele joga no mesmo aparelho: na vez dele, o dono faz a
  // jogada na tela.
  async function addGuest(i: number): Promise<void> {
    if (!game) return;
    const level = guestBotLevel;
    const botThinkMs = level ? Math.round(Number(guestBotSeconds) * 1000) : undefined;
    if (level && !isBotBudget(botThinkMs)) {
      error = "Escolha um tempo de 0,1 a 60 segundos em passos de 0,05 s.";
      return;
    }
    const name = guestName.trim() || (level ? "Bot" : "");
    if (!name) {
      error = "Dê um nome ao convidado.";
      return;
    }
    loading = true;
    error = "";
    try {
      const g = await post<GameDetail>(`/games/${game.id}/guest`, { slot: i, name, botLevel: level ?? undefined, botThinkMs,
        botStyle: hasDeepSearch(level) && stylesEnabled ? guestBotStyle : undefined,
        botNodeLimit: hasDeepSearch(level) ? guestBotNodes : undefined });
      game = g;
      selected = null;
      legal = new Set();
      guestSlot = null;
      guestName = "";
      message = `${level ? "Bot" : "Convidado"} ${name} inscrito na vaga ${i + 1}.`;
      if (promoSlot === i) loadPromoForSlot(i);
    } catch (e) {
      error = e instanceof Error ? e.message : "erro";
    } finally {
      loading = false;
    }
  }

  // Libera uma vaga ocupada (dono ou organização do campeonato, em pré-jogo).
  async function removeGuest(i: number): Promise<void> {
    if (!game) return;
    const player = game.players[i];
    if (!player || !confirm(`Remover "${player.name}" da vaga?`)) return;
    loading = true;
    error = "";
    try {
      const g = await post<GameDetail>(`/games/${game.id}/unregister`, { slot: i });
      game = g;
      selected = null;
      legal = new Set();
      if (guestSlot === i) {
        guestSlot = null;
        guestName = "";
      }
      message = "Vaga liberada.";
    } catch (e) {
      error = e instanceof Error ? e.message : "erro";
    } finally {
      loading = false;
    }
  }

  // "Inscrever" num slot vazio: se o usuário já tem um slot próprio, deduzimos
  // que outra pessoa vai jogar no MESMO aparelho → abre o formulário de
  // co-jogador (convidado, sem conta). Senão, inscreve o próprio usuário.
  function openGuestSlot(i: number, level: BotLevel | null): void {
    guestSlot = i;
    guestName = "";
    guestBotLevel = level;
    guestBotStyle = "equilibrado";
    guestBotSeconds = level ? defaultBotMs(level) / 1000 : undefined;
    guestBotNodes = null;
  }

  function onRegisterClick(i: number): void {
    if (!game) return;
    if (userSlot(game) !== null) {
      openGuestSlot(i, null);
    } else {
      void registerSlot(i);
    }
  }

  async function saveTeams(teams: number[]): Promise<void> {
    if (!game || loading) return;
    const id = game.id;
    loading = true;
    error = "";
    try {
      const updated = await post<GameDetail>(`/games/${id}/teams`, { teams });
      if (game?.id === id) game = updated;
    } catch (e) {
      error = e instanceof Error ? e.message : "Erro ao salvar times.";
    } finally {
      loading = false;
    }
  }

  function changeTeam(player: number, select: HTMLSelectElement) {
    if (!game) return;
    const teams = [...(game.teams ?? range(game.numPlayers))];
    const next = Number(select.value);
    select.value = String(teams[player]);
    teams[player] = next;
    void saveTeams(teams);
  }

  // Troca a posição de um slot na ordem de turnos (criador).
  async function moveSlot(pos: number, dir: 1 | -1): Promise<void> {
    if (!game) return;
    const order = [...game.turnOrder];
    const npos = pos + dir;
    if (npos < 0 || npos >= order.length) return;
    [order[pos], order[npos]] = [order[npos], order[pos]];
    loading = true;
    error = "";
    try {
      const g = await post<GameDetail>(`/games/${game.id}/reorder`, {
        turnOrder: order,
      });
      game = g;
    } catch (e) {
      error = e instanceof Error ? e.message : "erro";
    } finally {
      loading = false;
    }
  }

  // Aleatoriza a ordem de turnos (criador).
  async function shuffleSlots(): Promise<void> {
    if (!game) return;
    if (!confirm("Aleatorizar a ordem de turnos? A ordem atual será substituída.")) return;
    loading = true;
    error = "";
    try {
      const g = await post<GameDetail>(`/games/${game.id}/shuffle`);
      game = g;
      message = "Ordem de turnos aleatorizada.";
    } catch (e) {
      error = e instanceof Error ? e.message : "erro";
    } finally {
      loading = false;
    }
  }

  function defaultSetupSizes(dimensions: string, players: string): string {
    const count = Number(players);
    const side = dimensions !== "2" || count === 2 ? 8 : count <= 4 ? 14 : 22;
    return Array(Number(dimensions)).fill(side).join(",");
  }

  let pieceHelp: PieceHelp;

  $: chosenPiece = kindOptions.find((option) => option.kind === pieceKind);

  const families = Object.entries(PIECE_FAMILIES);
  $: catalogOptions = game ? kindOptionsFor(game.d).filter((option) =>
    !theme.settings.pieceCatalog || (
      (pieceFamily === "all" || (option.family ?? "original") === pieceFamily) &&
      searchText([option.label, option.kind, option.aliases].join(" ")).includes(searchText(pieceSearch))
    )
  ) : [];
  $: promotionOptionsShown = game ? kindOptionsFor(game.d).filter((option) =>
    (PROMOTION_KINDS as readonly string[]).includes(option.kind) &&
    searchText([option.label, option.kind, option.aliases].join(" ")).includes(searchText(promotionSearch))
  ) : [];

  function kindOptionsFor(d: number) {
    return kindOptions.filter((k) => k.minDim <= d);
  }

  // Versões vetoriais dos GIFs do Alfaerie original e peças desenhadas para o projeto.
  const PIECE_FILES: Partial<Record<string, string>> = {
    "king": "/pieces/alfaerie/wking.svg",
    "queen": "/pieces/alfaerie/wqueen.svg",
    "rook": "/pieces/alfaerie/wrook.svg",
    "bishop": "/pieces/alfaerie/wbishop.svg",
    "knight": "/pieces/alfaerie/wknight.svg",
    "pawn": "/pieces/alfaerie/wpawn.svg",
    "amazon": "/pieces/alfaerie/wamazon.svg",
    "unicorn": "/pieces/alfaerie/wunicorn.svg",
    "alfil": "/pieces/alfaerie/welephant.svg",
    "archbishop": "/pieces/alfaerie/wcardinal.svg",
    "camel": "/pieces/alfaerie/wcamel.svg",
    "camelrider": "/pieces/alfaerie/wcamelrider.svg",
    "champion": "/pieces/alfaerie/wchampion.svg",
    "chancellor": "/pieces/alfaerie/wchancellor.svg",
    "dabbaba": "/pieces/alfaerie/wwarmachine.svg",
    "ferz": "/pieces/alfaerie/wferz.svg",
    "giraffe": "/pieces/alfaerie/wgiraffe.svg",
    "gold-general": "/pieces/alfaerie/wgoldgeneral.svg",
    "grasshopper": "/pieces/alfaerie/wgrasshopper.svg",
    "griffon": "/pieces/alfaerie/wgryphon.svg",
    "hopper-lion": "/pieces/alfaerie/wlion.svg",
    "joker": "/pieces/alfaerie/wfool.svg",
    "lance": "/pieces/alfaerie/wlance.svg",
    "leo": "/pieces/alfaerie/wpaovao.svg",
    "newton-kangaroo": "/pieces/alfaerie/wkangaroo.svg",
    "nightrider": "/pieces/alfaerie/wnightrider.svg",
    "pao": "/pieces/alfaerie/wcannon.svg",
    "rhino": "/pieces/alfaerie/wrhino.svg",
    "silver-general": "/pieces/alfaerie/wsilvergeneral.svg",
    "squirrel": "/pieces/alfaerie/wsquirrel.svg",
    "wazir": "/pieces/alfaerie/wwazir.svg",
    "zebra": "/pieces/alfaerie/wzebra.svg",
    balloon: "/pieces/balloon.svg",
    duck: "/pieces/duck.svg",
  };

  function cellAccessibility(label: string, piece: { kind: string; player: number } | undefined, g: GameDetail): string {
    if (!piece) return label + ", vazia";
    return label + ", " + pieceLabel(piece.kind) + (piece.player < 0 ? "" : " de " + playerNameFor(g, piece.player));
  }

  function cellPieceColor(id: string, piece: { kind: string; player: number }, colors: (string | null)[]): string {
    return piece.kind === "duck" ? "var(--duck-color, #fbbf24)" : playerColor(id, piece.player, colors);
  }

  function pieceSymbol(kind: string): string {
    return kindOptions.find((option) => option.kind === kind)?.symbol ?? kind[0].toUpperCase();
  }

  function pieceOutline(value?: string | null): string {
    return value === "fill" ? "currentColor" : value ?? "#000000";
  }

  function pieceFile(kind: string): string | undefined {
    return PIECE_FILES[kind];
  }

  // ---------- helpers de fetch ----------

  function reqOpts(
    method: "GET" | "POST" | "PATCH" | "DELETE",
    body?: unknown
  ): RequestInit {
    const headers: Record<string, string> = {};
    if (method === "POST" || method === "PATCH")
      headers["content-type"] = "application/json";
    if (sessionToken) headers["authorization"] = `Bearer ${sessionToken}`;
    return {
      method,
      headers,
      body:
        (method === "POST" || method === "PATCH") && body === undefined
          ? undefined
          : JSON.stringify(body),
    };
  }

  /** Erro HTTP carregando o status do servidor (para distinguir 404 etc.). */
  function httpError(message: string, status: number): Error {
    return Object.assign(new Error(message), { status });
  }

  async function post<T>(path: string, body?: unknown): Promise<T> {
    const res = await apiFetch(`${API}${path}`, reqOpts("POST", body));
    const data = await res.json().catch(() => null);
    if (!res.ok) throw httpError((data?.error as string) ?? "erro", res.status);
    return data as T;
  }

  async function get<T>(path: string): Promise<T> {
    const res = await apiFetch(`${API}${path}`, reqOpts("GET"));
    const data = await res.json().catch(() => null);
    if (!res.ok) throw httpError((data?.error as string) ?? "erro", res.status);
    return data as T;
  }

  async function del(path: string): Promise<void> {
    const res = await apiFetch(`${API}${path}`, reqOpts("DELETE"));
    if (!res.ok) {
      const data = (await res.json().catch(() => null)) ?? null;
      throw httpError((data?.error as string) ?? "erro", res.status);
    }
  }

  async function delData<T>(path: string): Promise<T> {
    const res = await apiFetch(`${API}${path}`, reqOpts("DELETE"));
    const data = (await res.json().catch(() => null)) ?? null;
    if (!res.ok) throw httpError((data?.error as string) ?? "erro", res.status);
    return data as T;
  }

  async function patch<T>(path: string, body?: unknown): Promise<T> {
    const res = await apiFetch(`${API}${path}`, reqOpts("PATCH", body));
    const data = await res.json().catch(() => null);
    if (!res.ok) throw httpError((data?.error as string) ?? "erro", res.status);
    return data as T;
  }

  // ---------- sessão (token em localStorage, válido o máximo possível) ----------

  function delay(ms: number): Promise<void> {
    return new Promise((r) => setTimeout(r, ms));
  }

  /**
   * Valida a sessão no boot.
   * - 200 → usuário restabelecido (lista de jogos)
   * - 401 → token inválido → limpa e mostra o login
   * - erro de rede / outro → mantém o token e marca `offline` (servidor fora)
   * Faz retry com backoff pra sobreviver a servidor ainda iniciando.
   */
  async function boot(): Promise<void> {
    const t = android ? android.token() : localStorage.getItem(USER_KEY);
    if (!t) {
      user = null;
      offline = false;
      booting = false;
      return;
    }
    const id = linkedGameId();
    const initial = id && game?.id !== id
      ? get<GameDetail>(`/games/${id}`).then(detail => ({ detail }), error => ({ error }))
      : undefined;
    let res: Response | null = null;
    for (let i = 0; i < 6; i++) {
      try {
        res = await apiFetch("/api/users/me", {
          headers: { authorization: `Bearer ${t}` },
        });
        break;
      } catch {
        // servidor fora do ar: tenta de novo
      }
      await delay(700 * (i + 1));
    }
    if (res === null) {
      offline = true; // sem resposta: mantém token, espera o servidor
    } else if (res.ok) {
      sessionToken = t;
      user = (await res.json()) as User;
      offline = false;
      if (user.suggestPasswordChange) openPwChange();
    } else if (res.status === 401) {
      if (android) android.savePlayer("", "", "");
      else if (localStorage.getItem(USER_KEY) === t) localStorage.removeItem(USER_KEY);
      user = null;
      offline = false;
    } else {
      offline = true;
    }
    booting = false;
    if (user) {
      void refreshTransfers();
      if (id && initial && id === linkedGameId() && game?.id !== id) {
        void selectGame(id, initial);
      } else {
        void openLinkedGame();
      }
    }
  }

  function rememberLogin({ token, ...account }: AuthenticatedUser): void {
    if (android) {
      if (!android.savePlayer(account.id, account.name, token)) {
        throw new Error("Não foi possível salvar a sessão no Android.");
      }
    } else localStorage.setItem(USER_KEY, token);
    sessionToken = token;
    user = account;
    void refreshTransfers();
  }

  async function registerUser(): Promise<void> {
    const name = authName.trim();
    if (!name) {
      authError = "Informe um nome.";
      return;
    }
    if (authPassword.length < 6) {
      authError = "A senha precisa ter pelo menos 6 caracteres.";
      return;
    }
    if (authPassword !== authConfirm) {
      authError = "A senha não confere.";
      return;
    }
    authLoading = true;
    authError = "";
    try {
      const u = await post<AuthenticatedUser>("/users", { name, password: authPassword });
      rememberLogin(u);
      message = `${u.name}, bem-vindo!`;
      error = "";
      void refreshGames();
      void openLinkedGame();
    } catch (e) {
      authError = e instanceof Error ? e.message : "erro";
    } finally {
      authLoading = false;
    }
  }

  async function login(): Promise<void> {
    const name = authName.trim();
    if (!name || !authPassword) {
      authError = "Informe nome e senha.";
      return;
    }
    authLoading = true;
    authError = "";
    try {
      const u = await post<AuthenticatedUser>("/auth/login", { name, password: authPassword });
      rememberLogin(u);
      message = `${u.name}, bem-vindo!`;
      error = "";
      if (u.suggestPasswordChange) openPwChange();
      void refreshGames();
      void openLinkedGame();
    } catch (e) {
      authError = e instanceof Error ? e.message : "erro";
    } finally {
      authLoading = false;
    }
  }

  // ---------- troca de senha (sugestão do admin) ----------

  function openPwChange(): void {
    newPw = "";
    newPwConfirm = "";
    pwChangeError = "";
    pwChangeOpen = true;
  }

  function closePwChange(): void {
    pwChangeOpen = false;
    newPw = "";
    newPwConfirm = "";
    pwChangeError = "";
  }

  async function savePwChange(): Promise<void> {
    if (newPw.length < 6) {
      pwChangeError = "A senha precisa ter pelo menos 6 caracteres.";
      return;
    }
    if (newPw !== newPwConfirm) {
      pwChangeError = "As senhas não conferem.";
      return;
    }
    pwChanging = true;
    pwChangeError = "";
    try {
      const r = await patch<User>("/users/me", { password: newPw });
      if (user) user = { ...user, ...r, suggestPasswordChange: false };
      closePwChange();
      message = "Senha atualizada.";
      error = "";
    } catch (e) {
      pwChangeError = e instanceof Error ? e.message : "erro";
    } finally {
      pwChanging = false;
    }
  }

  function logout(): void {
    if (android) {
      if (!android.savePlayer("", "", "")) {
        error = "Não foi possível encerrar a sessão no Android.";
        return;
      }
    } else if (localStorage.getItem(USER_KEY) === sessionToken) localStorage.removeItem(USER_KEY);
    sessionToken = "";
    user = null;
    championshipDraftId = "";
    fixturesChampionshipId = "";
    roster = [];
    championshipUsers = [];
    myInvitations = [];
    invitationsOwner = "";
    notifiedInvitations = new Set();
    invitationAlert = "";
    invitationRequest++;
    accountDialog = null;
    adminDialogOpen = false;
    accountTransfers = [];
    transferRequest++;
    offline = false;
    booting = false;
    closePwChange();
    message = "";
    error = "";
    void refreshGames();
  }

  // Atualiza nome e/ou senha do usuário logado (via PATCH /users/me).
  async function saveUser(name: string, password: string): Promise<void> {
    const trimmed = name.trim();
    if (!trimmed) throw new Error("Informe um nome.");
    const r = await patch<{
      id: string;
      name: string;
      createdAt: string;
      suggestPasswordChange: boolean;
    }>("/users/me", { name: trimmed, ...(password ? { password } : {}) });
    if (user) {
      user = {
        id: r.id,
        name: r.name,
        createdAt: r.createdAt,
        suggestPasswordChange: r.suggestPasswordChange,
      };
    }
    if (user) android?.savePlayer(user.id, user.name, sessionToken);
    message = "Conta atualizada.";
  }

  function toggleAuthMode(): void {
    authMode = authMode === "login" ? "register" : "login";
    authError = "";
  }

  // Envia o formulário (submit do <form> dispara o salvamento no navegador).
  function onAuthSubmit(e: Event): void {
    e.preventDefault();
    if (authMode === "login") login();
    else registerUser();
  }

  // Tenta de novo validar a sessão (servidor fora do ar).
  function retryBoot(): void {
    offline = false;
    booting = true;
    void boot();
  }

  // ---------- lista e seleção ----------

  async function refreshGames(): Promise<void> {
    try {
      games = await get<GameSummary[]>("/games");
    } catch {
      // ruído de rede no polling: ignora
    }
    await Promise.all([refreshMyInvitations(), refreshChampionships()]);
  }

  async function refreshGame(): Promise<void> {
    if (!game) return;
    const prev = game;
    try {
      const g = await getEnteredGame(prev.id);
      if (game?.id !== prev.id || g.history.length < game.history.length) return;
      game = g;
      // O tabuleiro mudou (jogada de outro jogador / push do servidor):
      // limpa seleção/marcações antigas para não sobrepor o estado novo.
      if (g.lastUpdatedAt !== prev.lastUpdatedAt) {
        selected = null;
        legal = new Set();
        pendingAction = null;
      }
      void refreshGameInvites();
    } catch (e) {
      // Jogo excluído por outro client: fecha a tela do jogo.
      if (game?.id === prev.id && e !== null && typeof e === "object" && (e as { status?: number }).status === 404) {
        backToHome();
        error = "Este jogo foi excluído.";
        return;
      }
      // ruído de rede no polling/push: ignora
    }
  }

  async function refreshMyInvitations(): Promise<void> {
    const owner = user?.id;
    if (!owner) return;
    const request = ++invitationRequest;
    try {
      const invitations = await get<MyInvitation[]>("/invitations");
      if (request !== invitationRequest || user?.id !== owner) return;
      if (invitationsOwner !== owner) {
        invitationsOwner = owner;
        notifiedInvitations = new Set();
      }
      const newInvitations = invitations.filter(inv => !notifiedInvitations.has(inv.id));
      myInvitations = invitations;
      notifiedInvitations = new Set(invitations.map(inv => inv.id));
      if (!invitations.length) invitationAlert = "";
      if (newInvitations.length) {
        invitationAlert = newInvitations.length === 1
          ? newInvitations[0].creatorName + " convidou você para " + newInvitations[0].gameName
          : "Você recebeu " + newInvitations.length + " convites para jogar.";
        if (!android && document.hidden && typeof Notification !== "undefined" && Notification.permission === "granted") {
          try {
            const alert = new Notification("Convite para jogar Xadrez", { body: invitationAlert, tag: "xadrez-invites" });
            alert.onclick = () => { window.focus(); backToHome(); alert.close(); };
          } catch { /* O aviso continua disponível na interface do jogo. */ }
        }
      }
    } catch {
      // A próxima consulta atualiza os convites.
    }
  }

  async function enableInvitationNotifications(): Promise<void> {
    invitationPermission = await Notification.requestPermission();
  }

  async function refreshChampionships(): Promise<void> {
    if (!user) return;
    const request = ++championshipRequest;
    try {
      const result = await get<Championship[]>("/championships");
      if (request === championshipRequest) championships = result;
    } catch {
      // A próxima consulta atualiza a classificação.
    }
  }

  function localDateInput(iso?: string): string {
    if (!iso) return "";
    const date = new Date(iso);
    return new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
  }

  function scheduleLabel(iso: string): string {
    return new Date(iso).toLocaleString("pt-BR", { dateStyle: "medium", timeStyle: "short" });
  }

  async function saveNoShow(championshipId: string, minutes: number | null | "auto"): Promise<void> {
    loading = true;
    error = "";
    message = "";
    try {
      await patch(`/championships/${championshipId}/no-show`, { minutes });
      await refreshGames();
      message = "Prazo para entrar atualizado.";
    } catch (err) {
      error = err instanceof Error ? err.message : "Não foi possível salvar o prazo.";
    } finally {
      loading = false;
    }
  }

  function toggleFinishedMatches(id: string): void {
    const hidden = new Set(hiddenFinishedChampionships);
    if (!hidden.delete(id)) hidden.add(id);
    hiddenFinishedChampionships = hidden;
  }

  function championshipMatchGroups(matches: Championship["matches"], hideFinished: boolean) {
    const order: Record<Status, number> = { active: 0, pre: 1, finished: 2 };
    const groups = new Map<number, Championship["matches"]>();
    for (const match of matches) {
      if (hideFinished && match.status === "finished") continue;
      const round = match.round ?? 0;
      const group = groups.get(round) ?? [];
      group.push(match);
      groups.set(round, group);
    }
    return [...groups].map(([round, group]) => ({
      round, matches: group.sort((a, b) => order[a.status] - order[b.status]),
    }));
  }

  async function addChampionship(): Promise<void> {
    loading = true;
    error = "";
    try {
      const championship = await post<Championship>("/championships", { name: championshipName, scoring: championshipScore });
      championshipName = "";
      await refreshChampionships();
      setChampionshipOpen(championship.id, true);
    } catch (err) {
      error = err instanceof Error ? err.message : "Erro ao criar campeonato.";
    } finally {
      loading = false;
    }
  }

  async function saveChampionshipScoring(id: string, scoring: ChampionshipScoring): Promise<void> {
    loading = true;
    error = "";
    try {
      await patch(`/championships/${id}`, { scoring });
    } catch (err) {
      error = err instanceof Error ? err.message : "Erro ao salvar a pontuação do campeonato.";
    } finally {
      await refreshChampionships();
      loading = false;
    }
  }

  function setChampionshipOpen(id: string, open: boolean): void {
    if (open === openChampionships.has(id)) return;
    const next = new Set(openChampionships);
    if (open) next.add(id);
    else next.delete(id);
    openChampionships = next;
  }

  function createChampionshipModel(id: string): void {
    setChampionshipOpen(id, true);
    championshipDraftId = id;
    void tick().then(() => createPanel?.scrollIntoView({ block: "start", behavior: "smooth" }));
  }

  async function openFixtureForm(id: string): Promise<void> {
    setChampionshipOpen(id, true);
    if (fixturesChampionshipId !== id) {
      fixturesChampionshipId = id;
      roster = [];
      rosterSearch = "";
      fixtureMode = "single";
      scheduleDraft = "";
    }
    try {
      championshipUsers = await get<UserSummary[]>("/users");
    } catch (err) {
      error = err instanceof Error ? err.message : "Não foi possível carregar os jogadores.";
    }
  }

  function fixtureCount(players: number, seats: number, mode: FixtureMode): number {
    if (players < seats) return 0;
    if (mode === "single") return players === seats ? 1 : 0;
    if (mode === "elimination") return (players - 1) % (seats - 1) === 0 ? (players - 1) / (seats - 1) : 0;
    let count = 1;
    for (let i = 0; i < seats && count <= 512; i++) count *= players - i;
    return count;
  }

  async function generateFixtures(championship: Championship): Promise<void> {
    if (!championship.model) return;
    loading = true;
    error = "";
    message = "";
    try {
      const result = await post<{ created: number; queued: number }>(`/championships/${championship.id}/fixtures`, {
        mode: fixtureMode,
        playerIds: roster,
        scheduledAt: scheduleDraft ? new Date(scheduleDraft).toISOString() : undefined,
      });
      fixturesChampionshipId = "";
      roster = [];
      scheduleDraft = "";
      const created = result.created === 1 ? "Uma partida criada." : `${result.created} partidas criadas.`;
      message = result.queued === 0 ? created : result.queued === 1
        ? `${created} Uma partida na fila.`
        : `${created} ${result.queued} partidas na fila.`;
      await refreshGames();
    } catch (err) {
      error = err instanceof Error ? err.message : "Não foi possível montar as partidas.";
    } finally {
      loading = false;
    }
  }

  async function deleteChampionship(championship: Championship): Promise<void> {
    if (!confirm(`Excluir "${championship.name}" e todas as suas partidas e convites?`)) return;
    loading = true;
    error = "";
    try {
      await del(`/championships/${championship.id}`);
      if (fixturesChampionshipId === championship.id) fixturesChampionshipId = "";
      if (championshipDraftId === championship.id) championshipDraftId = "";
      setChampionshipOpen(championship.id, false);
      message = "Campeonato excluído.";
      await refreshGames();
    } catch (err) {
      error = err instanceof Error ? err.message : "Não foi possível excluir o campeonato.";
    } finally {
      loading = false;
    }
  }

  async function cancelChampionship(championship: Championship): Promise<void> {
    if (!confirm(`Cancelar "${championship.name}" e cancelar os convites das partidas?`)) return;
    loading = true;
    error = "";
    try {
      await post(`/championships/${championship.id}/cancel`);
      fixturesChampionshipId = "";
      if (championshipDraftId === championship.id) championshipDraftId = "";
      message = "Campeonato cancelado.";
      await refreshGames();
    } catch (err) {
      error = err instanceof Error ? err.message : "Não foi possível cancelar o campeonato.";
    } finally {
      loading = false;
    }
  }

  async function saveSchedule(): Promise<void> {
    if (!game || !scheduleEdit) return;
    loading = true;
    error = "";
    try {
      const updated = await patch<GameDetail>(`/games/${game.id}/schedule`, {
        scheduledAt: new Date(scheduleEdit).toISOString(),
      });
      if (game?.id === updated.id) game = updated;
      await refreshChampionships();
    } catch (err) {
      error = err instanceof Error ? err.message : "Erro ao reagendar a partida.";
    } finally {
      loading = false;
    }
  }

  async function callReserve(gameId: string, slot: number, reserved: boolean): Promise<void> {
    const note = reserved ? " O convite dessa vaga será retirado." : "";
    if (!confirm(`Chamar o bot reserva para a vaga ${slot + 1}?${note}`)) return;
    loading = true;
    error = "";
    message = "";
    try {
      const updated = await post<GameDetail>(`/games/${gameId}/call-reserve`, { slot });
      if (game?.id === updated.id) game = updated;
      message = `Bot reserva ocupa a vaga ${slot + 1}.`;
      await refreshGames();
    } catch (err) {
      error = err instanceof Error ? err.message : "Não foi possível chamar o bot reserva.";
      await Promise.all([refreshChampionships(), refreshGame()]);
    } finally {
      loading = false;
    }
  }

  async function cancelReserveMatch(gameId: string, slot: number): Promise<void> {
    if (!confirm("Chamar o reserva para esta vaga deixaria apenas bots na partida. Cancelar a partida sem atribuir pontos?")) return;
    loading = true;
    error = "";
    message = "";
    try {
      const updated = await post<GameDetail>(`/games/${gameId}/cancel-reserve-match`, { slot });
      if (game?.id === updated.id) game = updated;
      message = "Partida cancelada sem pontuação.";
      await refreshGames();
    } catch (err) {
      error = err instanceof Error ? err.message : "Não foi possível cancelar a partida.";
      await Promise.all([refreshChampionships(), refreshGame()]);
    } finally {
      loading = false;
    }
  }

  async function saveReserveBot(reserveBot: ReserveBotConfig | null, championshipId?: string): Promise<void> {
    const id = game?.id;
    if (!championshipId && !id) return;
    loading = true;
    error = "";
    try {
      if (championshipId) {
        await post(`/championships/${championshipId}/reserve-bot`, { reserveBot });
        await refreshChampionships();
      } else {
        const updated = await post<GameDetail>(`/games/${id}/reserve-bot`, { reserveBot });
        if (game?.id === updated.id) game = updated;
      }
      message = "Bot reserva salvo.";
    } catch (err) {
      error = err instanceof Error ? err.message : "Erro ao configurar o bot reserva.";
    } finally {
      loading = false;
    }
  }

  async function refreshTransfers(): Promise<void> {
    if (!user) return;
    const request = ++transferRequest;
    try {
      const offers = await get<AccountTransfer[]>("/transfers");
      if (request === transferRequest) accountTransfers = offers;
    } catch (e) {
      if (request === transferRequest && (e as { status?: number })?.status === 401) {
        logout();
        authError = "Sua sessão foi encerrada. Entre com uma conta ativa.";
      }
    }
  }

  let profileRequest = 0;
  async function refreshAdminRole(): Promise<void> {
    if (!user) return;
    const token = sessionToken;
    const request = ++profileRequest;
    try {
      const profile = await get<User>("/users/me");
      if (request !== profileRequest || token !== sessionToken || user?.id !== profile.id) return;
      if (user.isAdmin === profile.isAdmin && user.isRootAdmin === profile.isRootAdmin) return;
      user = { ...user, isAdmin: profile.isAdmin, isRootAdmin: profile.isRootAdmin };
      if (!isAdmin(user)) {
        adminDialogOpen = false;
        if (accountDialog === "password") accountDialog = null;
      }
      void refreshGameInvites();
      void refreshInviteCandidates();
    } catch {
      // A sessão é validada também por refreshTransfers.
    }
  }

  function openTransfers(): void {
    accountDialog = "transfer";
    void refreshTransfers();
  }

  async function sendTransfer(toId: string, includeTemplates: boolean): Promise<void> {
    await post<AccountTransfer>("/transfers", { toId, includeTemplates });
    await refreshTransfers();
  }

  async function acceptTransfer(id: string): Promise<void> {
    await post(`/transfers/${id}/accept`);
    await Promise.all([refreshTransfers(), refreshGames(), refreshGame(), refreshTemplates()]);
  }

  async function removeTransfer(id: string): Promise<void> {
    await del(`/transfers/${id}`);
    await refreshTransfers();
  }

  async function refreshGameInvites(): Promise<void> {
    if (!game || !isCreatorGame() || game.status !== "pre") {
      gameInvites = [];
      return;
    }
    try {
      const id = game.id;
      const r = await get<{ invitations: GameInvite[] }>(`/games/${id}/invites`);
      if (game?.id === id && game.status === "pre" && isCreatorGame()) gameInvites = r.invitations;
    } catch {
      // ruído de rede no polling: ignora
    }
  }

  async function refreshInviteCandidates(): Promise<void> {
    if (!game || !isCreatorGame() || game.status !== "pre") {
      usersCache = [];
      return;
    }
    try {
      usersCache = await get<UserSummary[]>("/users");
    } catch {
      // ruído de rede no polling: ignora
    }
  }

  // Eventos do WebSocket: refaz o GET correspondente e deixa a tela em sync.
  function handleWsMessage(msg: WsMessage): void {
    if (msg.type === "bot-task") {
      if (botService) void botService.run(msg);
      else rejectBotTask(msg.id);
      return;
    }
    if (msg.type === "bot-fleet") {
      if (user && sessionToken) {
        botFleet = msg;
        botService?.watch(msg);
      }
      return;
    }
    if (msg.type === "bot-cancel") {
      botService?.cancel(msg.id);
      return;
    }
    if (msg.type === "games") {
      void refreshGames();
      if (msg.refreshOpenGame) void refreshGame();
      return;
    }
    if (msg.type === "invitations") {
      void refreshMyInvitations();
      return;
    }
    if (msg.type === "templates") {
      void refreshTemplates();
      return;
    }
    if (msg.type === "accounts" || msg.type === "welcome") {
      if (msg.type === "welcome") void refreshGames();
      void refreshTransfers();
      void refreshAdminRole();
      return;
    }
    if (game && msg.id === game.id) {
      if (msg.type === "game") void refreshGame();
      else if (msg.type === "chat") void refreshChat();
    }
    if (msg.type === "game") void refreshGames();
  }

  // Chat: busca as mensagens + bans do jogo atual (polling de 5s e ações).
  async function refreshChat(): Promise<void> {
    if (!game) return;
    const id = game.id;
    try {
      const c = await get<ChatResponse>(`/games/${id}/chat`);
      if (game && game.id === id) {
        chatMessages = c.chat;
        chatBans = c.chatBans;
      }
    } catch {
      // ruído de rede no polling: ignora
    }
  }

  function chatTime(at: string): string {
    return new Date(at).toLocaleTimeString("pt-BR", {
      hour: "2-digit",
      minute: "2-digit",
    });
  }

  async function sendChat(): Promise<void> {
    if (!game || chatSending) return;
    if (chatBannedMe) {
      error = "Você está banido do chat deste jogo.";
      return;
    }
    const text = chatText.trim();
    if (!text) return;
    chatSending = true;
    error = "";
    try {
      const c = await post<ChatResponse>(`/games/${game.id}/chat`, { text });
      chatMessages = c.chat;
      chatText = "";
    } catch (e) {
      error = e instanceof Error ? e.message : "erro";
    } finally {
      chatSending = false;
    }
  }

  // Banir/desbanir expectador do chat: permissão de jogador/criador.
  async function banChatUser(userId: string, name: string): Promise<void> {
    if (!game) return;
    if (!confirm(`Banir ${name} do chat deste jogo? Ele não poderá falar até ser desbanido.`)) return;
    try {
      await post<ChatResponse>(`/games/${game.id}/chat/ban`, { userId });
      await refreshChat();
    } catch (e) {
      error = e instanceof Error ? e.message : "erro";
    }
  }

  async function unbanChatUser(userId: string, name: string): Promise<void> {
    if (!game) return;
    try {
      await del(`/games/${game.id}/chat/ban/${userId}`);
      await refreshChat();
      message = `${name} desbanido do chat.`;
    } catch (e) {
      error = e instanceof Error ? e.message : "erro";
    }
  }

  function startRefresh(intervalMs: number): void {
    stopRefresh();
    refreshTimer = setInterval(() => {
      void refreshTransfers();
      void refreshAdminRole();
      if (game) {
        void refreshMyInvitations();
        refreshGame();
        refreshChat();
      } else {
        refreshGames();
        refreshTemplates();
      }
    }, intervalMs);
  }

  function stopRefresh(): void {
    if (refreshTimer !== null) {
      clearInterval(refreshTimer);
      refreshTimer = null;
    }
  }

  // O admin tem permissão de criador sobre todos os jogos.
  function isAdmin(u: User | null | undefined): boolean {
    return u?.isAdmin === true;
  }

  function isCreatorGame(): boolean {
    if (game === null || user === null) return false;
    return user.id === game.creator.id || isAdmin(user);
  }

  // Papel do usuário logado no jogo.
  type Role = "criador" | "jogador" | "expectador";
  function userRole(g: GameSummary | null): Role {
    const u = user;
    if (!u || !g) return "expectador";
    if (u.id === g.creator.id || isAdmin(u)) return "criador";
    if (g.players.some((p) => p.userId === u.id)) return "jogador";
    return "expectador";
  }

  function isPlayerGame(): boolean {
    const role = userRole(game);
    return role === "criador" || role === "jogador";
  }

  function roleLabel(): string {
    switch (userRole(game)) {
      case "criador":
        return "Criador";
      case "jogador":
        return "Jogador";
      default:
        return "Expectador";
    }
  }

  // ---------- lista de jogos: tempo, turno e ordenação ----------

  function timeAgo(iso: string): string {
    const then = new Date(iso).getTime();
    const diff = Date.now() - then;
    if (diff < 0) return "";
    const sec = Math.floor(diff / 1000);
    if (sec < 60) return "agora";
    const min = Math.floor(sec / 60);
    if (min < 60) return `${min} min atrás`;
    const hr = Math.floor(min / 60);
    if (hr < 24) return `${hr} h atrás`;
    const day = Math.floor(hr / 24);
    if (day < 7) return `${day} d atrás`;
    const wk = Math.floor(day / 7);
    if (wk < 4) return `${wk} sem atrás`;
    return new Date(then).toLocaleDateString("pt-BR", { day: "numeric", month: "numeric", year: "numeric" });
  }

  function lastActivity(g: GameSummary): string {
    return g.lastUpdatedAt ?? g.startedAt ?? g.createdAt;
  }

  // Slot PRÓPRIO (índice) do usuário logado no jogo, ou null (slots de
  // convidados não contam: o dono é o usuário, mas o jogador é o convidado).
  function userSlot(g: GameSummary | null | undefined): number | null {
    const u = user;
    if (!u || !g) return null;
    const p = g.players.find((p) => p.userId === u.id && !p.guest);
    return p ? p.id : null;
  }

  function isParticipant(
    g: GameSummary | null | undefined,
    u: User | null = user
  ): boolean {
    if (!u || !g) return false;
    if (u.id === g.creator.id || isAdmin(u)) return true;
    return g.players.some((p) => p.userId === u.id);
  }

  // O jogador atual do turno é um convidado (sem conta, mesmo aparelho)?
  function currentIsGuest(g: GameSummary): boolean {
    return g.players.find((p) => p.id === g.currentPlayer)?.guest === true;
  }

  // Ativo e a vez atual é de um slot do usuário logado — próprio ou
  // convidado dele (o dono joga os convidados na mesma tela).
  function isTheirTurn(
    g: GameSummary | null | undefined,
    u: User | null = user
  ): boolean {
    if (g === null || g === undefined || !u) return false;
    if (g.status !== "active") return false;
    const cur = g.players.find((p) => p.id === g.currentPlayer);
    return cur !== undefined && cur.userId === u.id && !cur.botLevel && !cur.reserveTakenOver;
  }

  function turnPlayerName(g: GameSummary): string {
    return g.players.find((p) => p.id === g.currentPlayer)?.name ?? "vazio";
  }

  // O usuário logado é o proponente da proposta de empate pendente?
  function isDrawProposer(): boolean {
    return !!game?.drawProposal && !!user && game.drawProposal.byUserId === user.id;
  }

  // Slots "outros" de uma proposta de empate = slots de usuários diferentes
  // do usuário proponente (convidados dele contam como ele).
  function drawOthersCount(g: GameSummary): number {
    if (!g.drawProposal) return 0;
    const byUserId = g.drawProposal.byUserId;
    return g.players.filter((p) => p.userId !== byUserId &&
      !g.time.flagged[p.id] && (!(g.duckChess || g.teams) || !g.eliminated.includes(p.id))).length;
  }

  function duckResultLabel(g: GameSummary, result: Extract<GameResult, { type: "duck" }>): string {
    const reason = result.reason === "stalemate" ? "ficou sem lances" :
      g.numPlayers === 2 ? "capturou o rei" : "ficou com o último rei";
    return `🦆 ${winnerName(g, result.winner)} venceu (${reason})`;
  }

  // Rótulo do resultado (tela do jogo). "" = jogo ainda sem resultado.
  function resultLabel(g: GameSummary): string {
    if (!g.result) return "";
    if (g.result.type === "duck") return duckResultLabel(g, g.result);
    if (g.result.type === "draw") return g.result.reason === "material" ? "🤝 Empate por material insuficiente" : "🤝 Empate";
    if (g.result.type === "checkmate") {
      const victim = g.result.mated === null ? "" : ` (eliminou ${playerNameFor(g, g.result.mated)})`;
      return `♚ Xeque-mate — ${winnerName(g, g.result.winner)} venceu${victim}`;
    }
    if (g.result.type === "score")
      return g.result.winner === null
        ? "🏆 Empate por pontuação"
        : `🏆 Vitória por pontuação: ${winnerName(g, g.result.winner)}`;
    if (g.result.type === "timeout")
      return `⏰ Tempo esgotado — vencedor: ${winnerName(g, g.result.winner)}`;
    const by = g.result.by === null ? "o criador" : playerNameFor(g, g.result.by);
    return `🏆 Vencedor: ${winnerName(g, g.result.winner)} (desistiu ${by})`;
  }

  // Rótulo curto (listagem).
  function resultShort(g: GameSummary): string {
    if (!g.result) return "";
    if (g.teams && g.result.type !== "draw" && g.result.winner !== null) return `Venceu ${winnerName(g, g.result.winner)}`;
    if (g.result.type === "duck") return duckResultLabel(g, g.result);
    if (g.result.type === "draw") return g.result.reason === "material" ? "🤝 empate por material insuficiente" : "🤝 empate";
    if (g.result.type === "checkmate")
      return `♚ ${winnerName(g, g.result.winner)} venceu por xeque-mate`;
    if (g.result.type === "score")
      return g.result.winner === null
        ? "🤝 empate por pontuação"
        : `🏆 venceu por pontuação (${winnerName(g, g.result.winner)})`;
    if (g.result.type === "timeout")
      return `⏰ ${winnerName(g, g.result.winner)} venceu por tempo`;
    return `🏆 ${winnerName(g, g.result.winner)} venceu`;
  }

  // ---------- tempo ----------

  // Duração compacta (5s, 2min, 1h30, 2d1h) para rótulos de controle de tempo.
  function fmtCompact(ms: number): string {
    const s = Math.max(0, Math.round(ms / 1000));
    if (s < 60) return `${s}s`;
    const m = Math.floor(s / 60);
    if (m < 60) return s % 60 ? `${m}m${s % 60}s` : `${m}min`;
    const h = Math.floor(m / 60);
    if (h < 24) return m % 60 ? `${h}h${String(m % 60).padStart(2, "0")}` : `${h}h`;
    const d = Math.floor(h / 24);
    return h % 24 ? `${d}d${h % 24}h` : `${d}d`;
  }

  // Rótulo curto do controle de tempo (listagem + tela de jogo). "" = sem tempo.
  function timeControlLabel(c: TimeControl): string {
    if (c.kind === "none") return "";
    const extras =
      (c.kind === "perMove" || c.kind === "total")
        ? `${c.delayMs > 0 ? ` +${fmtCompact(c.delayMs)} atraso` : ""}${c.incrementMs > 0 ? ` +${fmtCompact(c.incrementMs)} incr` : ""}`
        : "";
    if (c.kind === "hourglass") return `⏳ ${fmtCompact(c.baseMs)} cada`;
    if (c.kind === "perMove") return `⏱ ${fmtCompact(c.baseMs)}/jogada${extras}`;
    return `⏱ ${fmtCompact(c.baseMs)}${extras}`;
  }

  function validTimeControl(c: TimeControl): boolean {
    return c.kind === "none" || !c.dailyPause || isDailyClockPause(c.dailyPause);
  }

  // Relógio mm:ss (h:mm:ss acima de 1h).
  function formatClock(ms: number): string {
    const s = Math.max(0, Math.ceil(ms / 1000));
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    const ss = s % 60;
    if (h > 0) return `${h}:${String(m).padStart(2, "0")}:${String(ss).padStart(2, "0")}`;
    return `${m}:${String(ss).padStart(2, "0")}`;
  }

  async function saveTimeControl(): Promise<void> {
    if (!game || !timeDirty) return;
    const id = game.id;
    loading = true;
    error = "";
    try {
      const g = await post<GameDetail>(`/games/${id}/timeControl`, {
        timeControl: timeControlEdit,
      });
      if (game?.id === id) {
        game = g;
        message = "Tempo definido.";
      }
    } catch (e) {
      error = e instanceof Error ? e.message : "erro";
    } finally {
      loading = false;
    }
  }

  // ---------- regras de vitória ----------

  function rulesDirty(): boolean {
    if (!game) return false;
    return JSON.stringify(rulesEdit) !== JSON.stringify(game.rules);
  }

  async function saveRules(): Promise<void> {
    if (!game) return;
    loading = true;
    error = "";
    try {
      const g = await post<GameDetail>(`/games/${game.id}/rules`, {
        rules: rulesEdit,
      });
      game = g;
      message = "Regras salvas.";
    } catch (e) {
      error = e instanceof Error ? e.message : "erro";
    } finally {
      loading = false;
    }
  }

  // Rótulo curto das regras (listagem). 2p = clássico, sem rótulo.
  function searchText(value: string): string {
    return value.normalize("NFD").replace(/\p{Diacritic}/gu, "").trim().toLowerCase();
  }

  $: standaloneGames = (advancedMode ? sortedGames : sortGames(games, "mine", user)).filter(g => !g.championshipId);
  $: filteredGames = !advancedMode || !theme.settings.gameFilters ? standaloneGames : standaloneGames.filter((g) =>
    (gameStatusFilter === "all" || gameStatusFilter === g.status) &&
    searchText([g.name, g.creator.name, ...g.players.map((p) => p.name)].join(" ")).includes(searchText(gameSearch))
  );

  function rulesLabel(g: GameSummary): string {
    if (g.duckChess) return "🦆 Pato";
    if (g.numPlayers < 3) return "";
    return g.rules.victory === "score" ? "🏆 pontuação" : "👑 último rei";
  }

  function duckRulesSummary(numPlayers: number): string {
    const end = numPlayers === 2 ? "Vence quem captura o rei adversário." :
      "Capturar um rei elimina seu dono. Vence quem ficar com o último rei.";
    return `Mova uma peça e coloque o pato em outra casa vazia. A captura do último rei adversário encerra a partida antes de mover o pato. Não há xeque. ${end} Quem começa o turno sem lances legais também vence por afogamento.`;
  }

  function canVoteInGame(g: GameSummary, u: User | null): boolean {
    return !(g.duckChess || g.teams) || (u !== null && g.players.some((p) =>
      p.userId === u.id && !p.reserveTakenOver && !g.eliminated.includes(p.id) && !g.time.flagged[p.id]));
  }

  // Resumo textual das regras (tela pre, não-criador).
  function rulesSummary(g: GameSummary): string {
    if (g.duckChess) return duckRulesSummary(g.numPlayers);
    if (g.numPlayers < 3) {
      return "O rei não pode ser capturado. Xeque-mate vence. Afogamento ou material insuficiente para mate dá empate.";
    }
    const v = g.rules.victory === "score" ? "Pontuação" : "Último rei vivo";
    const f = g.rules.pieceFate === "inert" ? "peças inertes" : "peças removidas";
    const s =
      g.rules.staleCheck === "eliminate"
        ? "xeque parado elimina"
        : g.rules.staleCheck === "capture"
          ? "xeque parado torna o rei capturável"
          : "xeque parado pula a vez";
    const k =
      g.rules.victory === "score" && g.rules.kingless === "continue"
        ? " sem rei = continua"
        : "";
    return `${v} · ${f} · ${s}${k}`;
  }

  // Pontuação formatada (máx. 2 casas decimais).
  function formatScore(n: number): string {
    return (Math.round(n * 100) / 100).toString();
  }

  /** Nome exibido de um tipo de peça (pt-BR; `kindOptions`). */
  function pieceLabel(kind: string | null): string {
    if (kind === null) return "";
    if (kind === "duck") return "Pato";
    return kindOptions.find((k) => k.kind === kind)?.label ?? kind;
  }

  /** Dono da peça capturada no replay: o histórico guarda só o TIPO da
   * capturada (sem servidor alterado), então o dono é inferido: o jogador da
   * jogada imediatamente anterior (exato em 2p e no ciclo normal de turnos).
   * Fallback (jogador que se moveu duas vezes seguidas, ex.: regra "pass"): o
   * antecessor do movido na turnOrder. */
  function captureOwnerAt(
    moves: HistoryMoveEntry[],
    i: number,
    turnOrder: number[],
  ): number {
    const mover = moves[i]!.player;
    if (i > 0 && moves[i - 1]!.player !== mover) return moves[i - 1]!.player;
    const idx = turnOrder.indexOf(mover);
    if (idx > 0) return turnOrder[idx - 1]!;
    return turnOrder[turnOrder.length - 1]!;
  }

  /** Texto de uma linha do histórico (jogada ou evento final). As
   * coordenadas são exibidas na ORDEM ATUAL DO TABULEIRO (trocas/inversões
   * de eixos); o histórico oficial (servidor) continua em coordenadas core. */
  function historyLine(
    g: GameDetail,
    e: HistoryEntry,
    order: number[],
    flipRev: (number | null)[],
  ): string {
    if (e.type === "move") {
      let s = `#${e.n} ${playerNameFor(g, e.player)}: ${pieceLabel(e.piece)} ${displayCoordsLabel(e.from, order, flipRev)} → ${displayCoordsLabel(e.to, order, flipRev)}`;
      if (e.castling) s += " (roque)";
      if (e.captured) s += ` × ${pieceLabel(e.captured)}`;
      if (e.captured === "king" && e.capturedPlayer !== undefined) {
        s += ` de ${playerNameFor(g, e.capturedPlayer)}`;
      }
      for (const { kind, player } of e.removedPieces ?? []) {
        if (kind === "king") s += ` · rei de ${playerNameFor(g, player)} retirado`;
      }
      if (g.duckChess && g.numPlayers > 2 && e.captured === "king" && e.capturedPlayer !== undefined) {
        s += ` · ${playerNameFor(g, e.capturedPlayer)} saiu da partida`;
      }
      if (e.capturedAt) s += " (en passant)";
      if (e.duck) s += ` · Pato em ${displayCoordsLabel(e.duck.to, order, flipRev)}`;
      if (e.promoted) s += ` ⇒ ${pieceLabel(e.promoted)}`;
      if (e.checkmate !== null) s += " #";
      else if (e.checks.length > 0) s += " +";
      if (e.points !== 0) {
        s += ` (${e.points > 0 ? "+" : ""}${formatScore(e.points)})`;
      }
      return s;
    }
    switch (e.type) {
      case "duck":
        return duckResultLabel(g, e);
      case "resign":
        return `🏳️ Desistência de ${
          e.by === null ? "o criador" : playerNameFor(g, e.by)
        } — venceu ${winnerName(g, e.winner)}`;
      case "timeout":
        return `⏰ Tempo esgotado: ${playerNameFor(g, e.by)} perdeu — venceu ${winnerName(g, e.winner)}`;
      case "reserve":
        if (e.reason === "absence") return `🤖 O bot reserva assumiu a vaga de ${playerNameFor(g, e.player)} porque o prazo para entrar terminou.`;
        return e.reason === "vacancy"
          ? `🤖 O bot reserva preencheu a vaga ${e.player + 1} antes do início.`
          : `🤖 Jogada #${e.n} · o bot reserva assumiu a vaga de ${playerNameFor(g, e.player)} após o tempo esgotar.`;
      case "flag":
        return `⏰ Tempo esgotado: ${playerNameFor(g, e.by)} · peças retiradas: ${e.removedPieces.length}`;
      case "draw":
        return e.reason === "material" ? "🤝 Empate por material insuficiente" : "🤝 Empate";
      case "checkmate":
        return `♛ Xeque-mate! Venceu ${winnerName(g, e.winner)}${
          e.mated === null ? "" : ` — ${playerNameFor(g, e.mated)} foi mateado`
        }`;
      case "score":
        return e.winner === null
          ? "🤝 Empate por pontuação"
          : `🏆 Vitória por pontuação: ${winnerName(g, e.winner)}`;
      default:
        return "";
    }
  }

  // ---------- ordenação da listagem ----------

  function loadSortMode(): SortMode {
    const raw = localStorage.getItem(SORT_KEY);
    if (
      raw === "mine" ||
      raw === "created-desc" ||
      raw === "created-asc" ||
      raw === "recent"
    )
      return raw;
    return "mine";
  }

  function setListSort(mode: SortMode): void {
    listSort = mode;
    localStorage.setItem(SORT_KEY, mode);
  }

  function sortGames(
    gs: GameSummary[],
    mode: SortMode,
    u: User | null
  ): GameSummary[] {
    const rank: Record<Status, number> = { active: 0, pre: 1, finished: 2 };
    const byRecent = (a: GameSummary, b: GameSummary) =>
      new Date(lastActivity(b)).getTime() - new Date(lastActivity(a)).getTime();
    const byStatusThenRecent = (a: GameSummary, b: GameSummary) =>
      (rank[a.status] ?? 3) - (rank[b.status] ?? 3) || byRecent(a, b);
    if (mode === "created-desc" || mode === "created-asc") {
      const t = (g: GameSummary) =>
        new Date(g.createdAt || lastActivity(g)).getTime();
      const sorted = [...gs].sort((a, b) => t(b) - t(a));
      return mode === "created-asc" ? sorted.reverse() : sorted;
    }
    if (mode === "recent") return [...gs].sort(byRecent);
    // "mine": vez do usuário no topo, depois os jogos em que ele participa,
    // e por fim os demais (ativos antes de pré/finalizados; recente primeiro).
    const group = (g: GameSummary) =>
      isTheirTurn(g, u) ? 0 : isParticipant(g, u) ? 1 : 2;
    return [...gs].sort(
      (a, b) => group(a) - group(b) || byStatusThenRecent(a, b)
    );
  }

  // ---------- renomear jogo (criador) ----------
  function startRename(g: GameSummary): void {
    editingGameId = g.id;
    newName = g.name;
  }

  async function saveRename(): Promise<void> {
    const name = newName.trim();
    if (name.length === 0 || name.length > 50 || editingGameId == null) return;
    renameLoading = true;
    try {
      await patch(`/games/${editingGameId}`, { name });
      // Jogo aberto: atualiza o nome local na hora (o polling tardaria 5s).
      if (game && game.id === editingGameId) game = { ...game, name };
      editingGameId = null;
      message = "Nome do jogo atualizado.";
      error = "";
      void refreshGames();
    } catch {
      error = "Não deu pra renomear o jogo.";
    } finally {
      renameLoading = false;
    }
  }

  function cancelRename(): void {
    editingGameId = null;
  }

  function onRenameKeydown(e: KeyboardEvent): void {
    if (e.key === "Enter") saveRename();
  }

  // ---------- ações no jogo ----------

  function setGameLink(id: string | null): void {
    const url = new URL(window.location.href);
    if (url.searchParams.get("jogo") === id) return;
    if (id === null) url.searchParams.delete("jogo");
    else url.searchParams.set("jogo", id);
    window.history.replaceState(window.history.state, "", url);
  }

  function linkedGameId(): string | null {
    const id = new URL(window.location.href).searchParams.get("jogo");
    return id && /^[a-zA-Z0-9_-]+$/.test(id) ? id : null;
  }

  async function openLinkedGame(): Promise<void> {
    const id = linkedGameId();
    if (id && game?.id !== id) await selectGame(id);
  }

  type InitialGame = { detail: GameDetail } | { error: unknown };

  async function getEnteredGame(id: string, initial?: Promise<InitialGame>): Promise<GameDetail> {
    const fetched = await initial;
    // Reutiliza o detalhe público consultado em paralelo. Se a rede falhou
    // antes de o login terminar, consulta novamente com a conexão restabelecida.
    if (fetched && "error" in fetched && (fetched.error as { status?: number })?.status === 404) throw fetched.error;
    const detail = fetched && "detail" in fetched ? fetched.detail : await get<GameDetail>(`/games/${id}`);
    if (!detail.championshipId || detail.championshipModel || detail.status === "finished" ||
        !detail.players.some(p => p.userId === user?.id && p.entered === false && !p.reserveTakenOver)) return detail;
    try {
      return await post<GameDetail>(`/games/${id}/entry`);
    } catch {
      return detail;
    }
  }

  async function selectGame(id: string, initial?: Promise<InitialGame>): Promise<void> {
    guestSlot = null;
    game = null;
    selected = null;
    legal = new Set();
    message = "";
    error = "";
    loading = true;
    try {
      game = await getEnteredGame(id, initial);
      setGameLink(game.id);
      resetBoard();
      inviteUserId = "";
      inviteSlot = null;
      void refreshGameInvites();
      void refreshInviteCandidates();
    } catch (e) {
      if ((e as { status?: number })?.status === 404) setGameLink(null);
      error = e instanceof Error ? e.message : "erro";
    } finally {
      loading = false;
    }
  }

  // Convida o usuário selecionado ao slot selecionado (ou ao primeiro vazio).
  async function inviteUser(): Promise<void> {
    if (!game || !inviteUserId) return;
    const slot = effectiveInviteSlot;
    if (slot === null || slot === undefined) {
      error = "Não há slot vazio para convidar.";
      return;
    }
    loading = true;
    error = "";
    try {
      const r = await post<{ invitations: GameInvite[] }>(
        `/games/${game.id}/invites`,
        { userId: inviteUserId, slot }
      );
      gameInvites = r.invitations;
      inviteUserId = "";
      inviteSlot = null;
      await refreshInviteCandidates();
      message = "Convite enviado.";
    } catch (e) {
      error = e instanceof Error ? e.message : "erro";
    } finally {
      loading = false;
    }
  }

  // Revoga o convite de um usuário (só o criador/admin).
  async function revokeInvite(userId: string, name: string): Promise<void> {
    if (!game) return;
    if (!confirm(`Revogar o convite de ${name}?`)) return;
    loading = true;
    error = "";
    try {
      const r = await delData<{ invitations: GameInvite[] }>(
        `/games/${game.id}/invites/${userId}`
      );
      gameInvites = r.invitations;
      await refreshInviteCandidates();
      message = "Convite revogado.";
    } catch (e) {
      error = e instanceof Error ? e.message : "erro";
    } finally {
      loading = false;
    }
  }

  // Aceita um convite da lista da home: ocupa o slot e navega para o jogo.
  async function acceptInvitation(inv: MyInvitation): Promise<void> {
    loading = true;
    error = "";
    try {
      const g = await post<GameDetail>(`/invitations/${inv.id}/accept`);
      game = g;
      setGameLink(g.id);
      resetBoard();
      message = "Convite aceito — você está inscrito no jogo!";
      void refreshMyInvitations();
      void refreshGames();
    } catch (e) {
      error = e instanceof Error ? e.message : "erro";
    } finally {
      loading = false;
    }
  }

  // Vai para o próximo jogo em que a vez é do usuário (ciclo entre os que
  // atendem; sem outro além do atual o botão fica oculto → nunca chega aqui).
  function goNextTurnGame(): void {
    if (nextTurnGame) void selectGame(nextTurnGame.id);
  }

  function showChampionships(open: boolean): void {
    championshipsPage = open;
    const url = new URL(window.location.href);
    if (open) url.searchParams.set("campeonatos", "1");
    else {
      url.searchParams.delete("campeonatos");
      championshipDraftId = "";
    }
    window.history.replaceState(window.history.state, "", url);
    window.scrollTo(0, 0);
  }

  function onBack(): void {
    if (game) backToHome();
    else showChampionships(false);
  }

  function returnToChampionship(): void {
    const id = game?.championshipId;
    backToHome();
    if (id) {
      showChampionships(true);
      setChampionshipOpen(id, true);
      void tick().then(() => document.getElementById("championship-" + id)?.scrollIntoView({ block: "start" }));
    }
    void refreshGames();
  }

  function backToHome(): void {
    setGameLink(null);
    guestSlot = null;
    game = null;
    selected = null;
    legal = new Set();
    pendingAction = null;
    inviteUserId = "";
    inviteSlot = null;
    gameInvites = [];
    usersCache = [];
    message = "";
  }

  async function startGame(): Promise<void> {
    if (!game) return;
    loading = true;
    error = "";
    try {
      const g = await post<GameDetail>(`/games/${game.id}/start`);
      game = g;
      selected = null;
      legal = new Set();
      message = `Jogo iniciado! ${playerNameFor(g, g.currentPlayer)} joga.`;
    } catch (e) {
      error = e instanceof Error ? e.message : "erro";
    } finally {
      loading = false;
    }
  }

  // (inscrição agora via registerSlot no painel de jogadores)

  // Desistir = terminar o jogo unilateralmente; o vencedor é o jogador
  // seguinte na ordem de turnos (em 2p, o oponente).
  async function finishGame(): Promise<void> {
    if (!game) return;
    if (!confirm("Desistir do jogo? Ele termina agora e a vitória vai para o próximo jogador da vez. Não há volta.")) return;
    loading = true;
    error = "";
    try {
      const g = await post<GameDetail>(`/games/${game.id}/finish`);
      game = g;
      selected = null;
      legal = new Set();
      message = "Você desistiu. Jogo finalizado.";
    } catch (e) {
      error = e instanceof Error ? e.message : "erro";
    } finally {
      loading = false;
    }
  }

  // Empate: propor (reversível — o proponente cancela ou alguém joga).
  async function proposeDraw(): Promise<void> {
    if (!game) return;
    loading = true;
    error = "";
    try {
      const g = await post<GameDetail>(`/games/${game.id}/draw`);
      game = g;
      message = "Proposta de empate enviada aos outros jogadores.";
    } catch (e) {
      error = e instanceof Error ? e.message : "erro";
    } finally {
      loading = false;
    }
  }

  // Aceitar a proposta pendente; termina quando todos os outros aceitarem.
  async function acceptDraw(): Promise<void> {
    if (!game) return;
    if (!confirm("Aceitar a proposta de empate?")) return;
    loading = true;
    error = "";
    try {
      const g = await post<GameDetail>(`/games/${game.id}/draw/accept`);
      game = g;
      message = g.status === "finished" ? "Todos aceitaram: empate." : "Você aceitou o empate (aguardando os outros jogadores).";
    } catch (e) {
      error = e instanceof Error ? e.message : "erro";
    } finally {
      loading = false;
    }
  }

  // Rejeitar a proposta (ou cancelar, se você propôs). Uma rejeição basta.
  async function rejectDraw(): Promise<void> {
    if (!game) return;
    const wasProposer = isDrawProposer();
    loading = true;
    error = "";
    try {
      const g = await post<GameDetail>(`/games/${game.id}/draw/reject`);
      game = g;
      message = wasProposer ? "Proposta de empate cancelada." : "Proposta de empate rejeitada.";
    } catch (e) {
      error = e instanceof Error ? e.message : "erro";
    } finally {
      loading = false;
    }
  }

  async function deleteGame(): Promise<void> {
    if (!game) return;
    if (!confirm("Excluir este jogo? Não há volta.")) return;
    loading = true;
    error = "";
    try {
      await del(`/games/${game.id}`);
      backToHome();
      message = "Jogo excluído.";
      await refreshGames();
    } catch (e) {
      error = e instanceof Error ? e.message : "erro";
    } finally {
      loading = false;
    }
  }

  // ---------- templates de tabuleiro ----------

  $: allTemplates = [...localTemplates, ...templates];
  const basicTemplateLabels: Record<string, string> = {
    "modelo-padrao-2d-cruz-14": "2D · Cruz para 4 jogadores",
    "modelo-padrao-3d-campos-2": "3D · Duelo para 2 jogadores",
    "modelo-padrao-4d-campos-2": "4D · Duelo para 2 jogadores",
  };
  $: basicTemplates = Object.keys(basicTemplateLabels).flatMap((id) => {
    const template = templates.find((item) => item.id === id);
    return template ? [template] : [];
  });
  $: templateGroups = groupTemplates(allTemplates, templateFavorites);
  $: selectedTemplate =
    allTemplates.find((t) => t.id === selectedTemplateId) ?? null;
  // Deletáveis daqui: pessoais (local) + globais criados por você
  // (o admin pode excluir qualquer template global).
  $: deletableTemplateIds = new Set(allTemplates.filter(
    (t) => !t.creatorId || t.creatorId === user?.id || isAdmin(user)
  ).map(t => t.id));

  function groupTemplates(items: BoardTemplate[], favorites: Set<string>) {
    const sorted = [...items].sort((a, b) =>
      (a.d ?? 5) - (b.d ?? 5) || (a.numPlayers ?? 25) - (b.numPlayers ?? 25) ||
      Number(favorites.has(b.id)) - Number(favorites.has(a.id)) || a.name.localeCompare(b.name, "pt-BR"));
    const groups = new Map<string, BoardTemplate[]>();
    for (const item of sorted) {
      const label = `${item.d ? `${item.d}D` : "Dimensão livre"} · ${item.numPlayers ? `${item.numPlayers} jogadores` : "Nº de jogadores livre"}`;
      const group = groups.get(label);
      if (group) group.push(item);
      else groups.set(label, [item]);
    }
    return [...groups].map(([label, items]) => ({ label, items }));
  }

  function loadTemplateFavorites(): Set<string> {
    try {
      const saved: unknown = JSON.parse(localStorage.getItem(TPL_FAVORITES_KEY) ?? "[]");
      return new Set(Array.isArray(saved) ? saved.filter(id => typeof id === "string") : []);
    } catch {
      return new Set();
    }
  }

  function toggleTemplateFavorite(id: string): void {
    const favorites = new Set(templateFavorites);
    if (favorites.has(id)) favorites.delete(id);
    else favorites.add(id);
    localStorage.setItem(TPL_FAVORITES_KEY, JSON.stringify([...favorites]));
    templateFavorites = favorites;
  }

  function loadLocalTemplates(): BoardTemplate[] {
    try {
      const raw = localStorage.getItem(TPL_KEY);
      if (!raw) return [];
      const arr: unknown = JSON.parse(raw);
      if (!Array.isArray(arr)) return [];
      return arr.filter(
        (t): t is BoardTemplate =>
          typeof t === "object" &&
          t !== null &&
          typeof (t as BoardTemplate).id === "string" &&
          typeof (t as BoardTemplate).name === "string"
      );
    } catch {
      return [];
    }
  }

  function persistLocalTemplates(): void {
    localStorage.setItem(TPL_KEY, JSON.stringify(localTemplates));
  }

  async function refreshTemplates(): Promise<void> {
    try {
      templates = await get<BoardTemplate[]>("/templates");
    } catch {
      // ruído de rede no polling: ignora
    }
  }

  function templateSummary(t: BoardTemplate): string {
    const parts: string[] = [];
    if (t.d !== null && t.sizes !== null)
      parts.push(`${t.d}D ${t.sizes.join(" × ")}`);
    if (t.numPlayers !== null) parts.push(`${t.numPlayers} jogadores`);
    if (t.promotions?.some((p) => p !== null)) parts.push("planos de promoção");
    if (t.playerColors?.some((c) => c !== null)) parts.push("cores próprias");
    if (t.teams) parts.push(`${new Set(t.teams).size} times`);
    if (t.preset) return [...parts, RANDOM_2D_PRESETS[t.preset].description].join(" · ");
    const walls = t.pieces.filter((p) => p.kind === "wall").length;
    if (walls > 0) parts.push(`${walls} parede${walls === 1 ? "" : "s"}`);
    const pieces = t.pieces.length - walls;
    parts.push(`${pieces} peça${pieces === 1 ? "" : "s"}`);
    return parts.join(" · ");
  }

  // Seleciona um template e preenche o formulário "Novo jogo" com o que ele
  // define (dimensões/jogadores); as peças entram na criação do jogo.
  function applyTemplate(id: string | null): void {
    selectedTemplateId = id;
    if (id === null) return;
    const t = allTemplates.find((x) => x.id === id);
    if (!t) return;
    if (t.d !== null && t.sizes !== null) {
      const oldD = Number(setupDimensions);
      setupDimensions = String(t.d);
      setupSizes = t.sizes.join(",");
      customSetupSizes = false;
      if (JSON.stringify(setupRules) === JSON.stringify(defaultRules(oldD))) {
        setupRules = defaultRules(t.d);
      }
    }
    if (t.numPlayers !== null) {
      setupNumPlayers = String(t.numPlayers);
      if ((!t.sizes || !t.d) && !customSetupSizes) {
        setupSizes = defaultSetupSizes(setupDimensions, setupNumPlayers);
      }
    }
  }

  function onTemplateSelect(e: Event): void {
    const v = (e.target as HTMLSelectElement).value;
    applyTemplate(v === "" ? null : v);
  }

  // Peças do tabuleiro atual (tela de configuração) no formato de template.
  function currentBoardPieces(): TemplatePiece[] {
    if (!game) return [];
    return Object.entries(game.board.cells).map(([k, p]) => ({
      position: k.split("_").map(Number),
      kind: p.kind,
      player: p.player,
    }));
  }

  async function saveAsTemplate(): Promise<void> {
    if (!game) return;
    const name = tplName.trim();
    if (!name) {
      error = "Dê um nome ao modelo.";
      return;
    }
    loading = true;
    error = "";
    try {
      const data = {
        name,
        d: game.d,
        sizes: [...game.sizes],
        numPlayers: game.board.numPlayers,
        pieces: currentBoardPieces(),
        // Sempre levados: planos de promoção do jogo e cores atuais (com edições pendentes).
        promotions: [...game.promotions],
        playerColors: [...colorEdits],
        teams: game.teams ? [...game.teams] : undefined,
      };
      if (tplScope === "local") {
        localTemplates = [
          ...localTemplates,
          { id: crypto.randomUUID?.() ?? Array.from(crypto.getRandomValues(new Uint8Array(16)),
            (byte) => byte.toString(16).padStart(2, "0")).join(""), createdAt: new Date().toISOString(), ...data },
        ];
        persistLocalTemplates();
        message = `Modelo "${name}" salvo (pessoal, só neste navegador).`;
      } else {
        const t = await post<BoardTemplate>("/templates", data);
        templates = [...templates, t];
        message = `Modelo "${name}" salvo (global — visível para todos).`;
      }
      saveTplOpen = false;
      tplName = "";
    } catch (e) {
      error = e instanceof Error ? e.message : "erro";
    } finally {
      loading = false;
    }
  }

  async function deleteTemplate(t: BoardTemplate): Promise<void> {
    if (!confirm(`Excluir o modelo "${t.name}"?`)) return;
    loading = true;
    error = "";
    try {
      if (t.creatorId === undefined) {
        localTemplates = localTemplates.filter((x) => x.id !== t.id);
        persistLocalTemplates();
      } else {
        await del(`/templates/${t.id}`);
        templates = templates.filter((x) => x.id !== t.id);
      }
      if (selectedTemplateId === t.id) selectedTemplateId = null;
      if (templateFavorites.has(t.id)) toggleTemplateFavorite(t.id);
      message = "Modelo excluído.";
    } catch (e) {
      error = e instanceof Error ? e.message : "erro";
    } finally {
      loading = false;
    }
  }

  function modelTeams(teams: number[], numPlayers: number): number[] | undefined {
    if (teams.length === numPlayers) return teams;

    const retained = teams.slice(0, numPlayers);
    const groups = [...new Set(retained)];
    if (groups.length < 2 || groups.length === numPlayers) return undefined;
    const slots = retained.map(team => groups.indexOf(team));
    const counts = groups.map((_, index) => slots.filter(team => team === index).length);
    while (slots.length < numPlayers) {
      const smallest = counts.indexOf(Math.min(...counts));
      slots.push(smallest);
      counts[smallest]++;
    }
    return slots;
  }

  function createBasicGame(): Promise<void> {
    if (basicModel === "standard" || basicModel === "chess960") return createGame(basicModel);
    const template = basicTemplates.find((item) => item.id === basicModel);
    if (template) return createGame(undefined, template);
    basicModel = "standard";
    return createGame("standard");
  }

  async function createGame(preset?: "standard" | "duck" | Random2DPreset, basicTemplate?: BoardTemplate): Promise<void> {
    loading = true;
    error = "";
    try {
      let body: Record<string, unknown>;
      if (preset) {
        if (advancedMode) selectedTemplateId = null;
        body = preset === "standard" || preset === "duck"
          ? { preset: "standard", duckChess: preset === "duck", gameName: preset === "duck" ? "Pato 8×8" : "Padrão 8×8" }
          : { preset, gameName: RANDOM_2D_PRESETS[preset].name };
      } else {
        const template = basicTemplate ?? selectedTemplate;
        const sizes = basicTemplate?.sizes ?? setupSizes.split(",").map(Number);
        if (sizes.some((s) => !Number.isInteger(s) || s < 2)) {
          throw new Error(
            "tamanhos das dimensões inválidos (inteiros >= 2, separados por vírgula)"
          );
        }
        const dimensions = basicTemplate?.d ?? Number(setupDimensions);
        const numPlayers = basicTemplate?.numPlayers ?? Number(setupNumPlayers);
        body = {
          dimensions,
          sizes,
          numPlayers,
          gameName: template
            ? basicTemplateLabels[basicTemplate?.id ?? ""] ?? template.name
            : `Jogo ${setupDimensions}D`,
        };
        // Template selecionado: as peças entram na criação (POST /games aceita pieces).
        if (template && template.pieces.length > 0) {
          const dTpl = template.pieces[0].position.length;
          if (dTpl !== dimensions) {
            throw new Error(
              `o modelo "${template.name}" tem peças para ${dTpl}D, mas o formulário está em ${dimensions}D`
            );
          }
          body.pieces = template.pieces
            .filter(p => p.kind === "wall" || p.player < numPlayers)
            .map(p => ({
              position: p.position.join(","),
              kind: p.kind,
              player: p.player,
            }));
        }
        if (Array.isArray(template?.promotions)) {
          body.promotions = Array.from({ length: numPlayers }, (_, slot) =>
            template.promotions?.[slot] ?? null);
        }
        if (Array.isArray(template?.teams)) body.teams = modelTeams(template.teams, numPlayers);
        if (template?.preset) body.preset = template.preset;
        if (Array.isArray(template?.playerColors)) {
          body.playerColors = template.playerColors;
        }
        if (!basicTemplate) {
          if (setupDuck) {
            body.duckChess = true;
            if (numPlayers >= 3) body.rules = { pieceFate: setupRules.pieceFate };
          } else if (numPlayers >= 3) body.rules = setupRules;
        }
      }
      if (advancedMode && setupTime.kind !== "none") body.timeControl = setupTime;
      if (championshipDraftId) {
        body.championshipId = championshipDraftId;
        body.championshipModel = true;
      }
      const g = await post<GameDetail>("/games", body);
      championshipDraftId = "";
      game = g;
      setGameLink(g.id);
      selected = null;
      legal = new Set();
      resetBoard();
      message = `Jogo criado! ${user?.name ?? "você"} é o criador.`;
      await refreshGames();
    } catch (e) {
      error = e instanceof Error ? e.message : "erro";
    } finally {
      loading = false;
    }
  }

  // ---------- eventos de tabuleiro ----------

  function onDimensionSelect(e: Event) {
    const el = e.target as HTMLSelectElement;
    const oldD = Number(setupDimensions);
    selectedTemplateId = null;
    customSetupSizes = false;
    setupDimensions = el.value;
    setupSizes = defaultSetupSizes(setupDimensions, setupNumPlayers);
    // A pontuação padrão depende da dimensão: se o usuário ainda não editou
    // as regras, re-deriva os defaults da nova dimensão.
    if (JSON.stringify(setupRules) === JSON.stringify(defaultRules(oldD))) {
      setupRules = defaultRules(Number(setupDimensions));
    }
  }

  function onCellKeydown(e: KeyboardEvent, pos: number[]) {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      void onCellClick(pos);
      return;
    }
    if (e.key === "Escape" && pendingAction) {
      e.preventDefault();
      cancelPendingAction();
      return;
    }
    if (!game || !["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(e.key)) return;
    const cell = e.currentTarget as HTMLElement;
    const grid = cell.parentElement;
    if (!grid) return;
    const index = Array.prototype.indexOf.call(grid.children, cell);
    const cols = game.sizes[a0];
    const col = index % cols;
    const step = e.key === "ArrowUp" ? -cols : e.key === "ArrowDown" ? cols :
      e.key === "ArrowLeft" && col > 0 ? -1 : e.key === "ArrowRight" && col < cols - 1 ? 1 : 0;
    e.preventDefault();
    (grid.children.item(index + step) as HTMLElement | null)?.focus();
  }

  function onSizeInput(e: Event) {
    selectedTemplateId = null;
    customSetupSizes = true;
    setupSizes = (e.target as HTMLInputElement).value;
  }

  function onPlayerCountSelect(e: Event) {
    setupNumPlayers = (e.target as HTMLSelectElement).value;
    if (!selectedTemplateId && !customSetupSizes) {
      setupSizes = defaultSetupSizes(setupDimensions, setupNumPlayers);
    }
  }

  async function placePiece(pos: number[]): Promise<void> {
    if (!game) return;
    const key = pos.join("_");
    const piece = game.board.cells[key];
    const added = !piece; // som só quando a peça é colocada (remoção é silenciosa)
    loading = true;
    try {
      const body: Record<string, unknown> = { position: toApiCoords(key) };
      if (!piece) {
        body.kind = pieceKind;
        // Parede não pertence a nenhum jogador.
        body.player = pieceKind === "wall" ? -1 : placingPlayer;
      }
      const g = await post<GameDetail>(`/games/${game.id}/place`, body);
      game = g;
      error = "";
      if (added && theme.settings.moveSound) playPlaceSound();
    } catch (e) {
      error = e instanceof Error ? e.message : "erro";
    } finally {
      loading = false;
    }
  }

  function duckMoveNeedsPlacement(g: GameDetail, from: string, to: number[], board?: Board): boolean {
    if (!g.duckChess) return false;
    if (!board && g.board.cells[to.join("_")]?.kind !== "king") return true;
    return (board ?? Board.fromSnapshot(g.board)).requiresDuckPlacement(from.split("_").map(Number), to);
  }

  function playSelectedMove(g: GameDetail, from: string, to: number[]): void {
    const key = to.join("_");
    const board = sim?.board;
    const promotion = promotionForMove(g, from, to, board);
    if (theme.settings.confirmRequired || (promotion && promotion.options.length > 1) ||
        duckMoveNeedsPlacement(g, from, to, board)) {
      pendingAction = { type: "move", from, to: key };
    } else if (sim) {
      void doSimMove(from, key);
    } else {
      void doMove(from, key);
    }
  }

  async function onCellClick(pos: number[]): Promise<void> {
    if (suppressClick) {
      suppressClick = false;
      return;
    }
    if (!game || loading) return;
    if (duckPlacement && pendingAction) {
      if (!duckPlacement.board.canPlaceDuck(duckPlacement.move, pos)) {
        error = "Escolha uma casa vazia diferente da posição anterior do pato.";
        return;
      }
      error = "";
      pendingAction = { ...pendingAction, duckTo: pos.join("_") };
      return;
    }
    // Simulação: qualquer jogador, qualquer peça — fora do replay/status.
    if (sim) {
      const key = pos.join("_");
      const piece = sim.board.get(pos);
      if (selected && legal.has(key)) {
        playSelectedMove(game, selected, pos);
        return;
      }
      if (!piece) {
        selected = null; legal = new Set(); pendingAction = null;
        return;
      }
      if (piece.kind === "wall" || piece.player < 0) {
        message = piece.kind === "duck" ? "Mova uma peça primeiro e depois escolha a casa do pato." : "Parede: imóvel, não pertence a nenhum jogador.";
        selected = null; legal = new Set(); pendingAction = null;
        return;
      }
      if (sim.board.inertPlayers.has(piece.player)) {
        message = "Peças inertes não se movem.";
        return;
      }
      if (selected === key) {
        selected = null; legal = new Set(); pendingAction = null;
        return;
      }
      selected = key;
      pendingAction = null;
      legal = simLegalMoves(sim, pos);
      error = "";
      return;
    }
    if (replayStep > 0) {
      message =
        "Replay: use as setas do histórico para voltar à posição ao vivo.";
      return;
    }
    if (game.status === "finished") {
      message = "Jogo finalizado.";
      return;
    }
    const key = pos.join("_");

    if (game.status === "pre") {
      if (!advancedMode) return;
      if (!isCreatorGame()) {
        message = "Aguarde o criador configurar o tabuleiro e iniciar o jogo.";
        return;
      }
      // Em pre, a colocação de peça é direta (sem confirmação); a confirmação
      // por jogada só existe quando o jogo já começou (status active).
      void placePiece(pos);
      return;
    }

    if (userRole(game) === "expectador") {
      message = "Você é expectador neste jogo. Inscreva-se antes do início para jogar.";
      return;
    }

    if (!isTheirTurn(game, user)) {
      message = "Aguarde a sua vez.";
      return;
    }
    const piece = game.board.cells[key];
    if (piece?.kind === "duck") {
      message = "Mova uma peça primeiro e depois escolha a casa do pato.";
      return;
    }
    if (piece?.kind === "wall") {
      message = "Parede: imóvel, não pertence a nenhum jogador.";
      selected = null;
      legal = new Set();
      pendingAction = null;
      return;
    }
    if (piece && piece.player === game.board.currentPlayer) {
      if (selected === key) {
        selected = null;
        legal = new Set();
        pendingAction = null;
        return;
      }
      selected = key;
      pendingAction = null;
      await fetchLegal(key);
      return;
    }
    if (selected && legal.has(key)) {
      playSelectedMove(game, selected, pos);
      return;
    }
    selected = null;
    legal = new Set();
    pendingAction = null;
  }

  async function fetchLegal(from: string): Promise<void> {
    if (!game) return;
    const id = game.id;
    legal = new Set();
    error = "";
    try {
      const list = await get<{ from: number[]; to: number[] }[]>(
        `/games/${id}/moves?from=${encodeURIComponent(toApiCoords(from))}`
      );
      if (game?.id === id && selected === from) legal = new Set(list.map((m) => m.to.join("_")));
    } catch (e) {
      if (game?.id === id && selected === from) error = e instanceof Error ? e.message : "Falha ao buscar jogadas.";
    }
  }

  let botTask: BotTask | undefined;
  let botVisible = true;
  let botService: BotService | undefined;
  let botFleet: Fleet | undefined;
  let botStats: AnalysisStats | undefined;
  let serviceKey = "";
  const autoThreads = Math.max(1, Math.min(32, (navigator.hardwareConcurrency || 2) - 1));
  $: configureBotBrowser(user?.id, sessionToken, botVisible, theme.settings, wsStatus);

  function configureBotBrowser(owner: string | undefined, token: string, visible: boolean,
    settings: typeof theme.settings, status: WsStatus) {
    const enabled = settings.botEnabled && typeof Worker !== "undefined";
    const ponder = settings.botMemory && settings.botPonder;
    const continuous = ponder && settings.botContinuous;
    const threads = continuous ? settings.botThreads || autoThreads :
      ponder && navigator.hardwareConcurrency >= 4 ? 2 : 1;
    const key = JSON.stringify([owner, token, enabled, settings.botMemory, ponder, continuous, threads, status]);
    if (serviceKey !== key) {
      serviceKey = key;
      botService?.close();
      botService = undefined;
      botStats = undefined;
      botFleet = undefined;
      if (owner && token && enabled && status === "live") {
        botService = new BotService({ owner, memory: settings.botMemory, threads,
          mode: continuous ? "continuous" : ponder ? "short" : "off" }, {
          api: (path, body) => body ? post<GameDetail>(path, body) : get<GameDetail>(path),
          worker: browserWorker, launch: launchForecast, fail: rejectBotTask,
          stats: stats => { botStats = stats; }, current: task => { botTask = task; },
        });
      }
    }
    botService?.visibility(visible);
    setBotBrowser(owner ? token : "", visible, { enabled, threads, continuous });
  }


  $: turnSlot = game?.status === "active" ? game.players[game.currentPlayer] : null;
  $: turnReserve = turnSlot?.reserveTakenOver ? game?.reserveBot : null;
  $: turnBot = turnReserve?.level ?? turnSlot?.botLevel;

  $: stylesEnabled = !!game && !game.duckChess && game.rules.victory === "lastKing";
  $: classicSetup = !!game && game.status === "pre" && isClassicalStart(game.board, game.rules);
  $: stockfishAvailable = stockfishRuntime && !!game && game.status === "pre" && supportsStockfishStart(game.board, game.rules);

  async function enableClassicPromotions(): Promise<void> {
    if (!game || loading) return;
    const id = game.id;
    loading = true;
    error = "";
    try {
      const updated = await post<GameDetail>(`/games/${id}/classic-promotions`, {});
      if (game?.id !== id) return;
      game = updated;
      guestBotLevel = "stockfish";
      guestBotSeconds = defaultBotMs("stockfish") / 1000;
      guestBotNodes = null;
      guestBotStyle = "equilibrado";
      message = "Promoções clássicas salvas para os dois jogadores.";
    } catch (e) {
      error = e instanceof Error ? e.message : "erro";
    } finally {
      loading = false;
    }
  }

  async function saveBotSettings(slot: number, botThinkMs: number, botNodeLimit: StrategistNodeLimit | null, style: BotStyle): Promise<void> {
    if (!game) return;
    const id = game.id;
    try {
      const botStyle = stylesEnabled && hasDeepSearch(game.players[slot].botLevel) ? style : undefined;
      const updated = await post<GameDetail>(`/games/${id}/bot-time`, { slot, botThinkMs, botNodeLimit, botStyle });
      if (game?.id === id && game.history.length <= updated.history.length) {
        game = updated;
        error = "";
      }
    } catch (e) {
      if (game?.id === id) error = e instanceof Error ? e.message : "Não foi possível alterar a configuração do bot.";
    }
  }

  async function doMove(from: string, to: string, promotionKind?: string, duckTo?: string): Promise<void> {
    if (!game) return;
    const id = game.id;
    loading = true;
    try {
      const g = await post<GameDetail>(`/games/${id}/move`, {
        from: toApiCoords(from),
        to: toApiCoords(to),
        promotionKind,
        duckTo: duckTo === undefined ? undefined : toApiCoords(duckTo),
      });
      if (game?.id !== id) return;
      if (g.history.length >= game.history.length) game = g;
      selected = null;
      legal = new Set();
      message = g.result ? resultLabel(g) : `Jogada concluída. Vez de ${playerNameFor(g, g.currentPlayer)}.`;
      if (theme.settings.autoNextGame) {
        const next = myTurnGames.find((x) => x.id !== g.id);
        if (next) {
          await tick();
          if (game?.id === id) void selectGame(next.id);
        }
      }
    } catch (e) {
      if (game?.id !== id) return;
      error = e instanceof Error ? e.message : "erro";
    } finally {
      loading = false;
    }
  }

  function range(n?: number): number[] {
    const len = n != null ? n : 0;
    const out: number[] = [];
    for (let i = 0; i < len; i++) {
      out.push(i);
    }
    return out;
  }

  function toApiCoords(key: string): string {
    return key.replace(/_/g, ",");
  }

  onMount(() => {
    const onAndroidBack = (event: Event) => {
      const dialog = Array.from(document.querySelectorAll<HTMLDialogElement>("dialog[open]")).at(-1);
      if (dialog) dialog.close();
      else if (simMode) exitSimulation();
      else if (game) backToHome();
      else return;
      event.preventDefault();
    };
    const onAndroidForeground = (event: Event) => {
      const active = (event as CustomEvent<boolean>).detail;
      if (active === appForeground) return;
      appForeground = active;
      if (active) {
        openWs();
        void refreshGames();
        void refreshTemplates();
        void refreshGame();
        void refreshChat();
      } else closeWs();
    };
    if (android) {
      window.addEventListener(androidBackEvent, onAndroidBack);
      window.addEventListener("xadrez-android-foreground", onAndroidForeground);
    }
    const onBotVisibility = () => (botVisible = !document.hidden);
    onBotVisibility();
    document.addEventListener("visibilitychange", onBotVisibility);
    document.addEventListener("click", unlockPlaceSound, true);
    document.addEventListener("keydown", unlockPlaceSound, true);
    // Tema: aplica a cor base e escuta mudanças vindas do AppBar.
    applyTheme(theme);
    const onThemeChange = (e: Event) => {
      const custom = e as CustomEvent<ThemeConfig>;
      theme = custom.detail;
      // O painel de configurações definiu o padrão — desfaz a sobrescrita
      // temporária do botão rápido.
      coordsOverride = null;
      applyTheme(theme);
    };
    document.addEventListener(THEME_EVENT, onThemeChange);

    window.addEventListener("pointermove", onBoardMove);
    window.addEventListener("pointerup", onBoardUp);
    window.addEventListener("pointercancel", onBoardUp);
    window.addEventListener("resize", onWindowResize);

    // WebSocket: mantém a conexão aberta e entrega atualizações em push.
    const offWsStatus = onWsStatus((s) => {
      wsStatus = s;

    });
    const offWsMessage = onWsMessage((m) => {
      handleWsMessage(m);
    });
    openWs();

    void (async () => {
      await boot(); // valida a sessão (com retry); depois mostra a lista.
      void refreshGames();
      void refreshTemplates();
    })();

    return () => {
      window.removeEventListener(androidBackEvent, onAndroidBack);
      window.removeEventListener("xadrez-android-foreground", onAndroidForeground);
      document.removeEventListener("visibilitychange", onBotVisibility);
      document.removeEventListener("click", unlockPlaceSound, true);
      document.removeEventListener("keydown", unlockPlaceSound, true);
      botService?.close();
      offWsStatus();
      offWsMessage();
      closeWs();
      stopRefresh();
      if (nowTimer !== null) {
        clearInterval(nowTimer);
        nowTimer = null;
      }
      document.removeEventListener(THEME_EVENT, onThemeChange);
      window.removeEventListener("pointermove", onBoardMove);
      window.removeEventListener("pointerup", onBoardUp);
      window.removeEventListener("pointercancel", onBoardUp);
      window.removeEventListener("resize", onWindowResize);
    };
  });
</script>

<style>
  :global(body) {
    margin: 0;
  }
  main {
    max-width: 760px;
    margin: 0 auto;
    padding: 0;
    font-family: system-ui, sans-serif;
    background: transparent;
  }
  main.game-open {
    max-width: none;
    padding: 0 12px;
  }
  /* Tela do jogo: main sem cap de largura (o layout-root dimensiona as colunas). */
  main.game-open {
    max-width: none;
  }
  .public-help { text-align: center; margin-bottom: 14px; }
  .piece-help-row { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; margin-bottom: 8px; }
  .piece-help-row p { margin: 0; }
  h1 {
    text-align: center;
    margin: 12px 0 14px;
    padding: 0 16px;
    font-size: clamp(1.2rem, 4.5vw, 1.6rem);
    line-height: 1.3;
  }

  /* ─── Layout: shell + faixa de status + palco + drawer ─── */
  .game-shell {
    box-sizing: border-box;
    display: flex;
    flex-direction: column;
    height: 100dvh;
    overflow: hidden;
    padding: 4px 0 var(--appbar-h, 52px);
  }
  @media (min-width: 768px) {
    main {
      padding-top: var(--appbar-h, 52px);
    }
    main.game-open {
      padding-top: var(--appbar-h, 52px);
    }
    .game-shell {
      height: calc(100dvh - var(--appbar-h, 52px));
      padding: 10px 0 12px;
    }
  }
  main[data-status="pre"] .game-shell {
    height: auto;
    overflow: visible;
  }
  main[data-status="active"] h1,
  main[data-status="finished"] h1 {
    display: none;
  }
  .status-strip {
    box-sizing: border-box;
    flex: 0 0 auto;
    width: 100%;
    max-width: 980px;
    margin: 0 auto;
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 5px 12px;
    min-height: 46px;
    background: color-mix(in srgb, var(--ui-card), transparent 8%);
    border: 1px solid color-mix(in srgb, var(--ui-muted), transparent 55%);
    border-radius: 12px;
  }
  .banner-stack {
    flex: 0 0 auto;
    width: 100%;
    max-width: 980px;
    margin: 0 auto;
    display: flex;
    flex-direction: column;
    gap: 4px;
  }
  .banner-stack .strip-banner {
    width: 100%;
    max-width: none;
    margin: 0;
  }
  .banner-stack .message-strip {
    width: 100%;
    max-width: none;
    margin: 0;
  }

  /* ── Landscape (horizontal): faixa de status vira rail vertical à esquerda ── */
  .game-shell[data-mode="landscape"]:not([data-status="pre"]) {
    display: grid;
    grid-template-columns: 236px minmax(0, 1fr);
    grid-template-rows: auto 1fr;
    column-gap: 14px;
    row-gap: 8px;
    align-items: stretch;
    padding: 12px 20px 14px;
  }
  @media (max-width: 767px) {
    .game-shell[data-mode="landscape"]:not([data-status="pre"]) {
      padding-bottom: calc(var(--appbar-h, 52px) + 14px + env(safe-area-inset-bottom));
    }
  }
  .game-shell[data-mode="landscape"]:not([data-status="pre"]) .status-strip {
    grid-column: 1;
    grid-row: 1 / 3;
    width: 236px;
    max-width: none;
    margin: 0;
    min-height: 0;
    flex-direction: column;
    align-items: stretch;
    justify-content: space-between;
    gap: 10px;
    padding: 12px;
  }
  .game-shell[data-mode="landscape"]:not([data-status="pre"]) .strip-left {
    flex-direction: column;
    align-items: center;
    gap: 6px;
    text-align: center;
  }
  .game-shell[data-mode="landscape"]:not([data-status="pre"]) .strip-turn-name {
    white-space: normal;
    text-overflow: clip;
    display: -webkit-box;
    -webkit-line-clamp: 2;
    -webkit-box-orient: vertical;
    overflow: hidden;
  }
  .game-shell[data-mode="landscape"]:not([data-status="pre"]) .strip-clocks {
    flex-direction: column;
    align-items: stretch;
    gap: 6px;
  }
  .game-shell[data-mode="landscape"]:not([data-status="pre"]) .clock {
    width: 100%;
    justify-content: space-between;
  }
  .game-shell[data-mode="landscape"]:not([data-status="pre"]) .clock-name {
    min-width: 0;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .game-shell[data-mode="landscape"]:not([data-status="pre"]) .strip-right {
    flex-direction: column;
    align-items: stretch;
    gap: 6px;
  }
  .game-shell[data-mode="landscape"]:not([data-status="pre"]) .strip-right .next-turn {
    width: 100%;
    text-align: center;
  }
  .game-shell[data-mode="landscape"]:not([data-status="pre"]) .strip-right .drawer-btn {
    align-self: center;
  }
  .game-shell[data-mode="landscape"]:not([data-status="pre"]) .banner-stack {
    grid-column: 2;
    grid-row: 1;
    max-width: none;
  }
  .game-shell[data-mode="landscape"]:not([data-status="pre"]) .stage {
    grid-column: 2;
    grid-row: 2;
    min-width: 0;
    min-height: 0;
  }

  /* ── Retrato: barras de eixo ficam empilhadas horizontalmente abaixo do quadro ── */
  .game-shell[data-mode="portrait"] .board-row {
    flex-direction: column;
    justify-content: center;
    align-items: stretch;
    gap: 8px;
  }
  .game-shell[data-mode="portrait"] .board-row .board-center {
    order: 0;
    align-self: center;
    width: auto;
  }
  .game-shell[data-mode="portrait"] .board-row > :global(.axis-bar) {
    order: 1;
  }
  .game-shell[data-mode="portrait"] .board-controls {
    justify-content: flex-start;
  }
  .strip-left {
    flex: 0 1 auto;
    display: flex;
    align-items: center;
    gap: 8px;
    min-width: 0;
  }
  .strip-turn-name {
    font-weight: 600;
    color: var(--ui-text);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    font-size: 0.92rem;
  }
  .strip-badge {
    font-size: 0.72rem;
    padding: 2px 8px;
    border-radius: 999px;
    background: color-mix(in srgb, var(--ui-primary), transparent 25%);
    color: var(--ui-text);
    white-space: nowrap;
    flex: 0 0 auto;
  }
  .strip-role {
    font-size: 0.78rem;
    color: var(--ui-muted);
    white-space: nowrap;
  }
  .strip-clocks {
    flex: 1 1 auto;
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 8px;
    min-width: 0;
    overflow: hidden;
  }
  .strip-right {
    display: flex;
    align-items: center;
    gap: 8px;
    flex: 0 0 auto;
  }
  .strip-banner {
    box-sizing: border-box;
    flex: 0 0 auto;
    width: 100%;
    max-width: 980px;
    margin: 0 auto;
    padding: 2px 12px;
    font-size: 0.85rem;
    color: var(--ui-muted);
    text-align: center;
    overflow-wrap: anywhere;
  }
  .strip-banner.draw-line {
    color: color-mix(in srgb, var(--ui-confirm), var(--ui-text) 35%);
  }
  .strip-banner.turn-line {
    color: var(--ui-text);
    padding-top: 6px;
    padding-bottom: 6px;
  }
  .strip-banner.result-line {
    font-weight: 700;
    color: var(--ui-text);
  }
  .message-strip {
    box-sizing: border-box;
    flex: 0 0 auto;
    width: 100%;
    max-width: 980px;
    margin: 0 auto;
  }
  .stage {
    box-sizing: border-box;
    flex: 1 1 auto;
    min-height: 0;
    display: flex;
    flex-direction: column;
    gap: 6px;
    padding: 6px 12px 10px;
  }
  .stage.pre-stage {
    flex: 0 0 auto;
    min-height: auto;
    padding: 10px 12px 8px;
  }
  .board-controls {
    box-sizing: border-box;
    flex: 0 0 auto;
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: flex-end;
    gap: 6px 8px;
    padding: 0 2px;
    position: relative;
  }
  .board-row {
    box-sizing: border-box;
    flex: 1 1 auto;
    min-height: 0;
    min-width: 0;
    width: 100%;
    display: flex;
    align-items: stretch;
    justify-content: center;
    gap: 10px;
  }
  .stage.pre-stage .board-row {
    flex: 0 0 auto;
  }
  .board-center {
    box-sizing: border-box;
    align-self: center;
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 10px;
    min-width: 0;
    max-width: 100%;
  }
  .pre-panels {
    box-sizing: border-box;
    flex: 0 0 auto;
    width: 100%;
    max-width: 980px;
    margin: 0 auto;
    padding: 4px 12px 40px;
    display: flex;
    flex-direction: column;
    gap: 10px;
  }
  .pre-head {
    flex: 0 0 auto;
    padding: 4px 14px 0;
  }
  .setup-mode-row, .setup-mode, .basic-ready, .basic-promotion {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 8px;
  }
  .setup-mode-row { justify-content: space-between; }
  .setup-mode-row h2 { margin: 0; }
  .pre-head .setup-mode { margin-top: 6px; }
  .setup-mode button { margin: 0; }
  .setup-mode button[aria-pressed="true"] {
    outline: 2px solid currentColor;
    outline-offset: -2px;
  }
  .basic-create, .basic-promotion-form {
    display: grid;
    gap: 8px;
  }
  .basic-create { margin-top: 14px; }
  .basic-create button, .basic-promotion-form button { justify-self: start; }
  .basic-ready { justify-content: space-between; }
  .basic-ready .message { flex-basis: 100%; }
  .basic-promotion {
    padding: 6px 10px;
    color: var(--ui-muted);
  }
  .basic-promotion-form { padding: 4px 10px 10px; }
  .cell.basic-promotion-preview {
    outline: 2px solid var(--ui-confirm, #298443);
    outline-offset: -3px;
  }
  .drawer {
    box-sizing: border-box;
    position: fixed;
    top: 0;
    right: 0;
    bottom: 0;
    width: min(420px, 94vw);
    max-width: none;
    max-height: none;
    margin: 0 0 0 auto;
    padding: 0;
    border: 0;
    background: var(--ui-card);
    color: var(--ui-text);
    z-index: 401;
    display: flex;
    flex-direction: column;
    box-shadow: -12px 0 40px rgba(0, 0, 0, 0.35);
    border-left: 1px solid color-mix(in srgb, var(--ui-muted), transparent 40%);
    animation: drawer-in 0.18s ease-out;
  }
  .drawer::backdrop { background: #0008; }
  @keyframes drawer-in {
    from { transform: translateX(18px); }
    to { transform: translateX(0); }
  }
  .drawer-head {
    box-sizing: border-box;
    flex: 0 0 auto;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 12px 14px;
    border-bottom: 1px solid color-mix(in srgb, var(--ui-muted), transparent 60%);
  }
  .drawer-title {
    font-weight: 700;
    font-size: 0.95rem;
    color: var(--ui-text);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .drawer-close {
    width: 36px;
    height: 36px;
    border-radius: 8px;
    font-size: 1rem;
    cursor: pointer;
    border: none;
    background: var(--ui-secondary);
    color: var(--ui-text);
    flex: 0 0 auto;
  }
  .drawer-body {
    box-sizing: border-box;
    flex: 1 1 auto;
    overflow-y: auto;
    padding: 4px 14px 24px;
  }
  .drawer-section {
    padding: 12px 0;
    border-bottom: 1px solid color-mix(in srgb, var(--ui-muted), transparent 65%);
  }
  .drawer-section:last-child { border-bottom: none; }
  .drawer-section h3 {
    font-size: 0.75rem;
    letter-spacing: 0.08em;
    text-transform: uppercase;
    color: var(--ui-muted);
    margin: 0 0 10px;
  }
  .drawer-btn {
    width: 36px;
    height: 36px;
    border-radius: 8px;
    font-size: 1rem;
    cursor: pointer;
    border: none;
    background: var(--ui-secondary);
    color: var(--ui-text);
    font-weight: 700;
    display: flex;
    align-items: center;
    justify-content: center;
    flex: 0 0 auto;
  }
  .ctrl {
    box-sizing: border-box;
    width: 34px;
    height: 34px;
    padding: 0;
    font-size: 1.05rem;
    line-height: 1;
    border-radius: 8px;
    border: none;
    background: color-mix(in srgb, var(--ui-card), transparent 8%);
    color: var(--ui-text);
    cursor: pointer;
    flex: 0 0 auto;
  }
  .ctrl:hover { background: var(--ui-secondary); }
  .ctrl.on,
  .ctrl.expanded {
    background: var(--ui-primary);
    color: #fff;
  }
  .board-axes-label {
    display: none;
  }
  @media (max-width: 767px) {
    .drawer {
      top: auto;
      bottom: 0;
      left: 0;
      right: 0;
      width: 100%;
      height: min(74dvh, 640px);
      margin: auto 0 0;
      border-left: none;
      border-top: 1px solid color-mix(in srgb, var(--ui-muted), transparent 40%);
      border-radius: 18px 18px 0 0;
      animation: drawer-up 0.18s ease-out;
    }
    @keyframes drawer-up {
      from { transform: translateY(18px); }
      to { transform: translateY(0); }
    }
    .status-strip { flex-wrap: wrap; row-gap: 6px; }
  }
  /* ─── Convites (home + tela pre) ─── */

  .pending-invites {
    position: fixed;
    z-index: 15;
    inset: 58px 12px auto auto;
    max-width: min(32rem, calc(100vw - 24px));
    box-shadow: 0 2px 6px #0004;
  }
  @media (max-width: 767px) {
    .pending-invites { inset: auto 12px calc(var(--appbar-h, 52px) + 8px) auto; }
  }
  .championship-panel { margin-bottom: 1rem; }
  .create-panel { scroll-margin-top: 60px; }
  .pending-invites span { display: block; font-size: .8rem; font-weight: normal; }
  .championship-panel details { padding-block: 10px; }
  .championship-panel summary { cursor: pointer; font-weight: 600; }
  .championship-panel table { width: 100%; border-collapse: collapse; }
  .championship-panel th, .championship-panel td {
    padding: 6px;
    border-bottom: 1px solid var(--ui-border);
    text-align: start;
    overflow-wrap: anywhere;
  }
  .championship-match-list { margin-block: 1.25rem; }
  .championship-match-toolbar, .championship-match-head {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 0.5rem 0.75rem;
  }
  .championship-match-toolbar h3, .championship-match h5, .championship-match p { margin: 0; }
  .championship-match-grid {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(min(100%, 17rem), 1fr));
    gap: 0.75rem;
    margin-top: 0.75rem;
  }
  .championship-match {
    --match-status-color: #c18b28;
    display: grid;
    align-content: start;
    gap: 0.65rem;
    min-width: 0;
    overflow-wrap: anywhere;
    padding: 0.85rem;
    border: 1px solid var(--ui-border);
    border-inline-start: 4px solid var(--match-status-color);
    border-radius: 0.75rem;
    background: color-mix(in srgb, var(--match-status-color) 7%, var(--ui-card));
  }
  .championship-match[data-status="active"] { --match-status-color: var(--ui-confirm); }
  .championship-match[data-status="finished"] { --match-status-color: var(--ui-muted); }
  .championship-match[data-status="cancelled"] { --match-status-color: var(--ui-danger); }
  .championship-match h5 { font-size: 1rem; }
  .championship-match-status {
    padding: 0.2rem 0.55rem;
    border-radius: 1rem;
    background: color-mix(in srgb, var(--match-status-color) 20%, var(--ui-card));
    color: var(--ui-text);
    font-size: 0.75rem;
    font-weight: 650;
  }
  .championship-match-meta { color: var(--ui-muted); font-size: 0.82rem; }
  .championship-match-players { font-weight: 550; }
  .championship-match .btns { margin: 0; }
  .championship-fixtures { display: grid; gap: 10px; margin-block: 12px; }
  .championship-fixtures fieldset { min-inline-size: 0; }
  .championship-roster { display: grid; grid-template-columns: repeat(auto-fit, minmax(145px, 1fr)); gap: 6px; max-height: 12rem; overflow: auto; }
  .championship-roster label { overflow-wrap: anywhere; }
  .championship-round { margin: 14px 0 4px; }
  .championship-panel details, .create-panel { scroll-margin-top: 60px; }
  .championship-scoring { display: grid; gap: 4px; max-width: 100%; }
  .championship-scoring select { min-width: 0; max-width: 100%; }
  .match-schedule { display: grid; gap: 8px; margin-block: 10px; }
  .invites-hero {
    background: color-mix(in srgb, #e8b13f 10%, var(--ui-card));
    border: 1.5px solid color-mix(in srgb, #e8b13f 60%, transparent);
    border-radius: 12px;
    padding: 14px;
    margin-bottom: 16px;
    box-shadow: 0 2px 14px color-mix(in srgb, #e8b13f 20%, transparent);
  }
  .invites-hero-head {
    display: flex;
    align-items: center;
    gap: 10px;
    margin-bottom: 10px;
  }
  .invites-hero-icon {
    font-size: 1.5rem;
    line-height: 1;
  }
  .invites-hero h3 {
    margin: 0;
    font-size: 1.05rem;
    color: #b57614;
    font-weight: 700;
  }
  .invite-card {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    flex-wrap: wrap;
    background: var(--ui-card);
    border: 1px solid color-mix(in srgb, #e8b13f 35%, transparent);
    border-radius: 10px;
    padding: 10px 14px;
    margin-top: 8px;
  }
  .invite-card:first-of-type {
    margin-top: 0;
  }
  .invite-card-main {
    min-width: 0;
    flex: 1 1 240px;
  }
  .invite-card-title {
    font-weight: 700;
    font-size: 1.05rem;
  }
  .invite-card-meta {
    font-size: 0.85rem;
    color: var(--ui-muted);
    margin-top: 2px;
  }
  .invite-card-sep {
    margin: 0 5px;
    opacity: 0.6;
  }
  .invite-card-actions {
    display: flex;
    gap: 8px;
    flex: 0 0 auto;
  }
  .invites-panel .invite-form {
    display: flex;
    align-items: flex-end;
    gap: 10px;
    flex-wrap: wrap;
    margin: 10px 0 12px;
  }
  .invites-panel .invite-form label {
    font-size: 0.85rem;
    color: var(--ui-muted);
    font-weight: 600;
    display: block;
    margin-bottom: 4px;
  }
  .invites-panel .invite-form select,
  .invites-panel .invite-form button {
    padding: 8px 10px;
    border-radius: 8px;
    border: 1px solid color-mix(in srgb, var(--ui-muted) 35%, transparent);
    background: var(--ui-subtle);
    color: var(--ui-text);
    font-size: 0.95rem;
  }
  .invites-panel .invite-form select {
    max-width: 220px;
  }
  .invites-panel .invite-form button {
    background: linear-gradient(180deg, #eabf55, #d99a25);
    border-color: #b57614;
    color: #2b1c05;
    font-weight: 700;
    cursor: pointer;
  }
  .invites-panel .invite-form button:disabled {
    opacity: 0.45;
    cursor: default;
  }
  .invite-list {
    display: flex;
    flex-direction: column;
    gap: 6px;
    margin-top: 6px;
  }
  .invite-row {
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 8px 10px;
    border-radius: 8px;
    background: color-mix(in srgb, #e8b13f 6%, var(--ui-subtle));
    border: 1px solid color-mix(in srgb, #e8b13f 22%, transparent);
  }
  .invite-row-name {
    font-weight: 600;
  }
  .invite-row-slot {
    color: var(--ui-muted);
    font-size: 0.9rem;
  }
  .invite-row-time {
    color: var(--ui-muted);
    font-size: 0.8rem;
    flex: 1;
    text-align: right;
  }
  .invite-row .tiny {
    margin-left: 4px;
  }

  .setup,
  .bar,
  .board-wrap {
    background: var(--ui-card);
    border-radius: 10px;
    padding: 14px;
    box-shadow: 0 1px 3px rgba(0, 0, 0, 0.1);
    margin-bottom: 16px;
  }
  .clocks {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
    margin-bottom: 16px;
  }
  .clock {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    padding: 4px 10px;
    border: 1px solid var(--ui-subtle);
    border-radius: 8px;
    background: var(--ui-card);
  }
  .clock.current {
    border-color: var(--ui-primary);
  }
  .clock strong {
    font-variant-numeric: tabular-nums;
  }
  .clock.flagged {
    opacity: 0.55;
    text-decoration: line-through;
  }
  .clock.low {
    border-color: var(--ui-danger);
    background: color-mix(in srgb, var(--ui-danger) 12%, var(--ui-card));
    animation: clock-pulse 1s ease-in-out infinite;
  }
  .clock.low strong {
    color: var(--ui-danger);
  }
  @keyframes clock-pulse {
    0%,
    100% {
      box-shadow: 0 0 0 0 color-mix(in srgb, var(--ui-danger) 40%, transparent);
    }
    50% {
      box-shadow: 0 0 0 6px transparent;
    }
  }
  .scores {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
    margin-bottom: 16px;
  }
  .score {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    padding: 4px 10px;
    border: 1px solid var(--ui-subtle);
    border-radius: 8px;
    background: var(--ui-card);
    font-size: 13px;
  }
  .score strong {
    font-variant-numeric: tabular-nums;
  }
  .score.current {
    border-color: var(--ui-primary);
  }
  .score.out {
    opacity: 0.55;
    text-decoration: line-through;
  }
  .rules-line {
    margin: 8px 0 0;
    font-size: 12px;
    color: var(--ui-muted);
  }
  .time-panel {
    margin-top: -4px;
  }
  label {
    display: block;
    margin: 8px 0 4px;
    font-weight: 600;
  }
  input,
  select {
    width: 100%;
    padding: 8px;
    border: 1px solid var(--ui-secondary);
    border-radius: 6px;
    font-size: 1rem;
  }
  button {
    padding: 8px 14px;
    border: none;
    border-radius: 6px;
    background: var(--ui-primary);
    color: #fff;
    cursor: pointer;
    font-size: 1rem;
  }
  button:hover {
    background: var(--ui-primary);
    filter: brightness(0.92);
  }
  button:disabled {
    opacity: 0.45;
    cursor: not-allowed;
  }
  button:disabled:hover {
    filter: none;
  }
  button.secondary {
    background: var(--ui-secondary);
    color: var(--ui-text);
  }
  button.danger {
    background: var(--ui-danger);
  }
  button.danger:hover {
    background: var(--ui-danger);
    filter: brightness(0.9);
  }
  .selected {
    background: var(--ui-primary) !important;
    color: #fff !important;
    filter: brightness(0.92);
  }
  .btns {
    display: flex;
    gap: 8px;
    margin-top: 12px;
    flex-wrap: wrap;
    align-items: center;
  }
  .row {
    display: flex;
    gap: 8px;
    align-items: center;
    flex-wrap: wrap;
    margin-top: 8px;
  }
  .hint {
    font-size: 0.9rem;
    color: var(--ui-muted);
  }
  .hint.blocking {
    color: var(--ui-text);
    font-weight: 600;
  }
  .bar {
    display: flex;
    justify-content: space-between;
    align-items: center;
    font-weight: 600;
    gap: 12px;
  }

  .game-head {
    display: flex;
    flex-direction: column;
    gap: 2px;
  }
  .game-title {
    font-size: 1.15rem;
    font-weight: 700;
    display: flex;
    align-items: center;
    gap: 4px;
    flex-wrap: wrap;
  }
  .game-sub {
    font-size: 0.85rem;
    color: var(--ui-muted);
    font-weight: 500;
  }
  .game-sub .turn-swatch {
    display: inline-block;
    vertical-align: -2px;
    margin: 0 3px 0 2px;
  }
  .bar-side {
    display: flex;
    gap: 8px;
    align-items: center;
    flex-shrink: 0;
  }
  .next-turn {
    font-size: 0.9rem;
    padding: 6px 12px;
    white-space: nowrap;
  }
  .role {
    font-size: 0.9rem;
    font-weight: 700;
    padding: 4px 12px;
    border-radius: 12px;
    background: var(--ui-subtle);
    white-space: nowrap;
  }
  .game-result {
    margin-top: 8px;
    font-size: 0.95rem;
    font-weight: 700;
  }

  .draw-banner {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px;
    margin: 10px 0;
    padding: 10px 14px;
    border: 1px solid var(--ui-secondary);
    border-radius: 10px;
    background: var(--ui-subtle);
    font-size: 0.95rem;
    font-weight: 600;
  }

  .turn-banner {
    display: flex;
    align-items: center;
    gap: 8px;
    margin: 10px 0;
    padding: 10px 14px;
    border-radius: 10px;
    font-size: 0.95rem;
    font-weight: 700;
    color: #fff;
    background: var(--ui-confirm);
    box-shadow: 0 0 0 2px color-mix(in srgb, var(--ui-confirm) 40%, transparent);
  }

  /* Histórico de jogadas (colapsável; fechado = só a última linha) */
  .history-panel {
    margin: 10px 0;
    border: 1px solid var(--ui-secondary);
    border-radius: 10px;
    background: var(--ui-subtle);
    overflow: hidden;
  }
  .history-head {
    display: flex;
    align-items: stretch;
  }
  .history-toggle {
    flex: 1;
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 6px;
    padding: 8px 14px;
    border: none;
    border-radius: 0;
    background: transparent;
    color: var(--ui-fg);
    font-size: 0.95rem;
    font-weight: 700;
    cursor: pointer;
  }
  .history-toggle:hover {
    background: color-mix(in srgb, var(--ui-secondary) 30%, transparent);
  }
  /* Replay do histórico (setas ← → ; somente visual) */
  .replay-ctrl {
    display: flex;
    align-items: center;
    gap: 4px;
    padding: 0 8px;
    border-left: 1px solid color-mix(in srgb, var(--ui-secondary) 40%, transparent);
  }
  .replay-btn {
    display: flex;
    align-items: center;
    justify-content: center;
    width: 28px;
    height: 26px;
    border: 1px solid var(--ui-secondary);
    border-radius: 6px;
    background: var(--ui-subtle);
    color: var(--ui-fg);
    font-size: 1rem;
    line-height: 1;
    cursor: pointer;
  }
  .replay-btn:hover:not(:disabled) {
    background: color-mix(in srgb, var(--ui-secondary) 30%, transparent);
  }
  .replay-pos {
    min-width: 76px;
    text-align: center;
    font-size: 0.8rem;
    color: var(--ui-muted);
    white-space: nowrap;
  }
  .history-line {
    padding: 5px 14px;
    font-size: 0.9rem;
    font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
    border-top: 1px solid color-mix(in srgb, var(--ui-secondary) 40%, transparent);
  }
  .history-list .history-line:first-child {
    border-top: none;
  }
  .history-last {
    border-top: 1px solid var(--ui-secondary);
    font-weight: 700;
  }
  .history-end {
    font-weight: 700;
    background: color-mix(in srgb, var(--ui-secondary) 25%, transparent);
  }

  /* Simulação (por navegador) */
  .sim-banner {
    box-sizing: border-box;
    flex: 0 0 auto;
    align-self: center;
    max-width: 100%;
    margin-bottom: 6px;
    text-align: center;
    overflow-wrap: anywhere;
    background: #d97706;
    color: #fff8ed;
    font-size: 0.72rem;
    font-weight: 800;
    letter-spacing: 0.06em;
    text-transform: uppercase;
    padding: 4px 14px;
    border-radius: 999px;
    box-shadow: 0 2px 10px rgba(0, 0, 0, 0.35);
  }
  .sim-banner ~ .board-row { margin-bottom: 6px; }
  .board-frame.sim {
    outline: 3px dashed #d97706;
    outline-offset: 8px;
    border-radius: 16px;
  }
  .sim-result { color: #d97706; }
  .sim-tag {
    display: inline-block;
    margin-left: 6px;
    font-size: 0.65rem;
    font-weight: 700;
    color: #d97706;
    border: 1px solid #d97706;
    border-radius: 999px;
    padding: 0 6px;
    vertical-align: middle;
  }

  /* Chat do jogo (jogadores + expectadores) */
  .chat-panel {
    margin: 10px 0;
    border: 1px solid var(--ui-secondary);
    border-radius: 10px;
    background: var(--ui-subtle);
    overflow: hidden;
  }
  .chat-toggle {
    width: 100%;
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 6px;
    padding: 8px 14px;
    border: none;
    border-radius: 0;
    background: transparent;
    color: var(--ui-text);
    font-size: 0.95rem;
    font-weight: 700;
    cursor: pointer;
  }
  .chat-toggle:hover {
    background: color-mix(in srgb, var(--ui-secondary) 30%, transparent);
  }
  .chat-tools {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 6px 14px;
    border-top: 1px solid var(--ui-secondary);
    font-size: 0.85rem;
    color: var(--ui-muted);
  }
  .chat-hide-spec {
    display: flex;
    align-items: center;
    gap: 6px;
    cursor: pointer;
    white-space: nowrap;
    flex: none;
  }
  .chat-list {
    max-height: 240px;
    overflow-y: auto;
    padding: 8px 14px;
    display: flex;
    flex-direction: column;
    gap: 5px;
  }
  .chat-line {
    display: flex;
    align-items: baseline;
    gap: 8px;
    flex-wrap: wrap;
    font-size: 0.9rem;
  }
  .chat-name {
    font-weight: 700;
  }
  .chat-spectator .chat-name,
  .chat-spectator .chat-text {
    color: var(--ui-muted);
  }
  .chat-time {
    font-size: 0.72rem;
    color: var(--ui-muted);
  }
  .chat-text {
    flex: 1;
    word-break: break-word;
  }
  .chat-ban,
  .chat-unban {
    margin-left: auto;
    padding: 2px 8px;
    font-size: 0.78rem;
    border-radius: 6px;
    border: 1px solid var(--ui-secondary);
    background: transparent;
    color: var(--ui-muted);
    cursor: pointer;
  }
  .chat-ban:hover {
    border-color: var(--ui-danger);
    color: var(--ui-danger);
    background: color-mix(in srgb, var(--ui-danger) 10%, transparent);
  }
  .chat-unban:hover {
    border-color: var(--ui-confirm);
    color: var(--ui-confirm);
  }
  .chat-empty {
    font-size: 0.9rem;
    color: var(--ui-muted);
  }
  .chat-banned-note {
    padding: 8px 14px;
    font-size: 0.85rem;
    font-weight: 600;
    color: var(--ui-danger);
    border-top: 1px solid var(--ui-secondary);
  }
  .chat-form {
    display: flex;
    gap: 8px;
    padding: 10px 14px;
    border-top: 1px solid var(--ui-secondary);
  }
  .chat-form input {
    flex: 1;
    padding: 6px 10px;
    font-size: 0.9rem;
    border-radius: 8px;
    border: 1px solid var(--ui-secondary);
    background: var(--ui-bg);
    color: var(--ui-text);
  }

  .actions {
    display: flex;
    gap: 8px;
    flex-wrap: wrap;
    margin-bottom: 12px;
    align-items: center;
  }
  .actions button {
    width: auto;
    font-size: 0.95rem;
  }
  .message {
    margin: 8px 0;
    padding: 10px;
    border-radius: 6px;
    background: var(--ui-subtle);
  }
  .error {
    background: var(--ui-danger);
    color: #fff;
  }
  .players {
    display: flex;
    gap: 6px;
    align-items: center;
    flex-wrap: wrap;
    font-size: 0.9rem;
    margin-bottom: 12px;
    color: var(--ui-muted);
  }
  .tag {
    background: var(--ui-subtle);
    color: var(--ui-primary);
    border-radius: 12px;
    padding: 2px 10px;
    font-weight: 600;
    font-size: 0.85rem;
  }
  .grid {
    display: grid;
    gap: 2px;
    width: 100%;
  }
  .cell {
    position: relative;
    aspect-ratio: 1;
    display: grid;
    place-items: center;
    border-radius: 3px;
    font-size: 1.25rem;
    cursor: pointer;
    user-select: none;
    min-width: 0;
  }
  /* Rei em xeque: anel vermelho por dentro da casa. */
  .cell.in-check {
    box-shadow: inset 0 0 0 3px var(--board-capture, #e2674a);
  }
  .cell-coord {
    position: absolute;
    font-size: 0.5rem;
    font-family: monospace;
    line-height: 1;
    color: var(--board-coord-fg, #fff);
    opacity: 0.35;
    pointer-events: none;
    text-shadow:
      0 1px 0 rgba(0, 0, 0, 0.55);
  }
  /* Canto da célula (config: alinhamento das coordenadas). */
  .cell-coord.tr { top: 2px; right: 3px; }
  .cell-coord.tl { top: 2px; left: 3px; }
  .cell-coord.bl { bottom: 2px; left: 3px; }
  .cell-coord.br { bottom: 2px; right: 3px; }
  /* Fundo arredondado (config: cor de fundo das coordenadas). */
  .cell-coord.has-bg {
    background: var(--board-coord-bg, transparent);
    border-radius: 3px;
    padding: 1px 3px;
    opacity: 1;
    text-shadow: none;
  }
  /* O modo expandido usa as próprias variáveis (config separada por modo). */
  .board-frame.expanded .cell-coord {
    color: var(--board-coord-fg-expanded, var(--board-coord-fg, #fff));
  }
  .board-frame.expanded .cell-coord.has-bg {
    background: var(--board-coord-bg-expanded, var(--board-coord-bg, transparent));
  }
  .cell.light {
    background: var(--board-light);
  }
  .cell.dark {
    background: var(--board-dark);
  }
  .cell.sel {
    outline: 3px solid var(--ui-primary);
    outline-offset: -3px;
  }
  /* Último movimento realizado (origem/destino): cor configurável no tema,
     misturada com a cor da casa para preservar o xadrez claro/escuro.
     REGRA DE PRIORIDADE: vem ANTES dos move/cap/dest para que a jogada em
     andamento (seleção/captura/destino pendente) continue na frente. */
  .cell.last-move-origin.light { background: color-mix(in srgb, var(--board-last-move-origin, #f59e0b) 45%, var(--board-light)); }
  .cell.last-move-origin.dark { background: color-mix(in srgb, var(--board-last-move-origin, #f59e0b) 45%, var(--board-dark)); }
  .cell.last-move-dest.light { background: color-mix(in srgb, var(--board-last-move-dest, #3b82f6) 45%, var(--board-light)); }
  .cell.last-move-dest.dark { background: color-mix(in srgb, var(--board-last-move-dest, #3b82f6) 45%, var(--board-dark)); }
  /* Casas da jogada da peça selecionada: a cor da casa muda (cores
     configuráveis no tema — Tabuleiro > Casas de movimento/captura),
     misturada com a cor da casa para preservar o xadrez claro/escuro.
     A peça na casa permanece normal (sem encolher). */
  .cell.move.light { background: color-mix(in srgb, var(--board-move) 45%, var(--board-light)); }
  .cell.move.dark { background: color-mix(in srgb, var(--board-move) 45%, var(--board-dark)); }
  .cell.cap.light { background: color-mix(in srgb, var(--board-capture) 55%, var(--board-light)); }
  .cell.cap.dark { background: color-mix(in srgb, var(--board-capture) 55%, var(--board-dark)); }
  /* Casa destino da jogada pendente: cor configurável (Tabuleiro > Casa de
     destino), misturada com a cor da casa para preservar o xadrez. */
  .cell.dest.light { background: color-mix(in srgb, var(--board-destination, #a855f7) 70%, var(--board-light)); }
  .cell.dest.dark { background: color-mix(in srgb, var(--board-destination, #a855f7) 70%, var(--board-dark)); }
  /* Planos de promoção (switch no tabuleiro): sobreposição sutil na casa,
     na cor da peça do dono do plano. Não mexe no fundo (move/cap/dest) nem
     no conteúdo (peça/coordenadas). */
  .cell.promo-mark::after {
    content: "";
    position: absolute;
    inset: 0;
    border-radius: inherit;
    background: color-mix(in srgb, var(--promo-color, #94a3b8) 42%, transparent);
    pointer-events: none;
  }
  .cell.promo-mark .piece {
    position: relative;
    z-index: 1;
  }
  .cell.promo-mark .wall-fill {
    position: relative;
    z-index: 1;
  }
  .cell.promo-mark .cell-coord {
    z-index: 1;
  }
  .piece {
    line-height: 1;
    text-shadow:
      1px 1px 0 rgba(255, 255, 255, 0.45),
      -1px -1px 0 rgba(0, 0, 0, 0.5);
  }
  /* O alfa recorta a peça inteira. A luminância recorta apenas o preenchimento. */
  .piece.img {
    position: relative;
    display: block;
    width: 92%;
    height: 92%;
    text-shadow: none;
    background: var(--piece-outline, #000);
    mask: var(--piece-img) center / contain no-repeat;
  }
  .piece.img::after {
    content: "";
    position: absolute;
    inset: 0;
    background: currentColor;
    mask: var(--piece-img) center / contain no-repeat;
    mask-mode: luminance;
  }
  /* Parede (peça imóvel sem dono): casa totalmente preenchida na cor do
     tema (⚙ → Tabuleiro → "Parede (casa preenchida)"). */
  .wall-fill {
    display: block;
    width: 100%;
    height: 100%;
    background: var(--board-wall, #374151);
    border-radius: 3px;
  }
  .booting-hint {
    font-size: 0.95rem;
    color: var(--ui-muted);
    padding: 24px 0;
    text-align: center;
  }

  .list {
    display: grid;
    gap: 8px;
  }
  .list-sort-row {
    display: flex;
    align-items: center;
    gap: 10px;
    flex-wrap: wrap;
  }
  .list-sort-row h2 {
    margin: 0;
  }
  .sort-label {
    margin: 0;
    font-size: 0.9rem;
    color: var(--ui-muted);
  }
  .sort-select {
    width: auto;
    padding: 6px 8px;
    font-size: 0.9rem;
  }
  .game-item {
    background: var(--ui-card);
    border: 1px solid var(--ui-secondary);
    border-radius: 10px;
    padding: 10px 12px;
    display: flex;
    flex-direction: column;
    gap: 6px;
    cursor: pointer;
  }
  .game-item:hover {
    border-color: color-mix(in srgb, var(--ui-primary) 55%, var(--ui-secondary));
  }
  .game-item:focus-visible {
    outline: 2px solid var(--ui-primary);
    outline-offset: 2px;
  }
  .game-item.gi-mine {
    border-color: color-mix(in srgb, var(--ui-primary) 45%, var(--ui-secondary));
    background: color-mix(in srgb, var(--ui-primary) 5%, var(--ui-card));
  }
  .game-item.gi-mine-turn {
    border-color: var(--ui-confirm);
    background: color-mix(in srgb, var(--ui-confirm) 8%, var(--ui-card));
    box-shadow: 0 0 0 2px color-mix(in srgb, var(--ui-confirm) 30%, transparent);
  }

  .gi-head {
    display: flex;
    align-items: center;
    gap: 6px;
    flex-wrap: wrap;
  }
  .gi-name {
    font-weight: 700;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    min-width: 0;
    flex: 1 1 auto;
  }
  .gi-badge {
    display: inline-block;
    padding: 1px 7px;
    border-radius: 10px;
    font-size: 0.7rem;
    font-weight: 800;
    letter-spacing: 0.2px;
    white-space: nowrap;
    text-transform: uppercase;
  }
  .gi-badge.gi-you {
    background: color-mix(in srgb, var(--ui-primary) 14%, var(--ui-card));
    color: var(--ui-primary);
  }
  .gi-badge.gi-turn {
    background: var(--ui-confirm);
    color: #fff;
    animation: gi-pulse 1.4s ease-in-out infinite;
  }
  @keyframes gi-pulse {
    0%, 100% { transform: scale(1); }
    50% { transform: scale(1.06); }
  }

  .gi-pencil {
    font-size: 0.9rem;
    line-height: 1;
    background: transparent;
    border: none;
    padding: 0;
    cursor: pointer;
    color: var(--ui-muted);
  }
  .gi-pencil:hover {
    color: var(--ui-primary);
  }
  .gi-name-edit {
    display: flex;
    gap: 4px;
    flex: 1 1 100%;
  }
  .gi-name-input {
    flex: 1 1 auto;
    min-width: 0;
    padding: 2px 8px;
    border: 1px solid var(--ui-primary);
    border-radius: 6px;
    font-size: 0.85rem;
    font-weight: 700;
    background: var(--ui-card);
    color: var(--ui-text);
  }
  .gi-name-input:focus {
    outline: none;
    border-color: var(--ui-primary);
    box-shadow: 0 0 0 2px color-mix(in srgb, var(--ui-primary) 30%, transparent);
  }
  .gi-edit-btn {
    font-size: 0.9rem;
    line-height: 1;
    padding: 0 8px;
    border-radius: 6px;
    border: 1px solid var(--ui-secondary);
    background: var(--ui-card);
    cursor: pointer;
  }
  .gi-save {
    background: var(--ui-confirm);
    border-color: var(--ui-confirm);
    color: #fff;
  }
  .gi-save:disabled {
    opacity: 0.6;
    cursor: default;
  }
  .gi-cancel {
    color: var(--ui-muted);
  }
  .gi-edit-btn:hover:not(:disabled) {
    border-color: var(--ui-primary);
  }

  .gi-turn-line {
    display: flex;
    align-items: center;
    gap: 5px;
    font-size: 0.85rem;
    font-weight: 600;
    color: var(--ui-text);
  }
  .gi-turn-line .slot-swatch {
    width: 10px;
    height: 10px;
    border-radius: 50%;
  }

  .gi-result {
    margin-top: 8px;
    font-size: 0.85rem;
    font-weight: 600;
    color: var(--ui-muted);
  }

  .gi-meta {
    font-size: 0.8rem;
    color: var(--ui-muted);
    display: flex;
    gap: 8px;
    align-items: center;
    flex-wrap: wrap;
  }
  .gi-meta.gi-meta-3 {
    justify-content: space-between;
  }
  .gi-config {
    font-weight: 600;
  }
  .gi-time {
    font-size: 0.76rem;
    color: var(--ui-muted);
  }

  .gi-players {
    display: flex;
    align-items: center;
    gap: 4px;
    flex-wrap: wrap;
    font-size: 0.78rem;
  }
  .gi-count {
    font-weight: 600;
    color: var(--ui-muted);
    margin-right: 4px;
  }
  .gi-chip {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    padding: 1px 6px;
    border-radius: 10px;
    background: var(--ui-subtle);
    font-weight: 600;
    white-space: nowrap;
    max-width: 80px;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .gi-chip .slot-swatch {
    width: 9px;
    height: 9px;
    border-radius: 50%;
    flex: 0 0 auto;
  }

  .badge {
    display: inline-block;
    padding: 1px 8px;
    border-radius: 12px;
    font-size: 0.72rem;
    font-weight: 700;
    text-align: left;
    white-space: nowrap;
  }
  .badge-pre {
    background: var(--ui-subtle);
    color: var(--ui-muted);
  }
  .badge-active {
    background: var(--ui-subtle);
    color: var(--ui-primary);
  }
  .badge-finished {
    background: var(--ui-card);
    border: 1px solid var(--ui-secondary);
    color: var(--ui-muted);
  }

  /* ---------- Tabuleiro (mobile-first) ---------- */
  .board-frame {
    box-sizing: border-box;
    position: relative;
    width: 100%;
    aspect-ratio: 1;
  }
  /* Expandido: largura do quadro e altura do viewport vêm de layoutExpandedFrame(). */
  .board-frame.expanded {
    aspect-ratio: auto;
    width: auto;
  }
  .board-viewport {
    width: 100%;
    height: 100%;
    flex: 1 1 auto;
    min-width: 0;
    min-height: 0;
    overflow: hidden;
    position: relative;
    touch-action: none;
    border-radius: 10px;
    background: var(--board-viewport);
    cursor: grab;
    user-select: none;
  }
  .board-viewport:active {
    cursor: grabbing;
  }
  .board-transform {
    will-change: transform;
    transform-origin: top left;
    display: block;
  }
  .coords-toggle {
    width: 34px;
    height: 34px;
    padding: 0;
    font-size: 1.1rem;
    line-height: 1;
    border-radius: 6px;
    border: none;
    background: color-mix(in srgb, var(--ui-card), transparent 8%);
    color: var(--ui-muted);
    cursor: pointer;
  }
  .coords-toggle:hover {
    background: var(--ui-card);
    color: var(--ui-text);
  }
  .coords-toggle.on {
    background: var(--ui-primary, #2563eb);
    color: #fff;
  }

  /* Tela de alternância do plano de promoção (switch no tabuleiro). */
  .promo-switch-wrap {
    display: inline-flex;
    align-items: center;
    gap: 7px;
  }
  .promo-switch-label {
    font-size: 0.78rem;
    color: var(--ui-muted);
    white-space: nowrap;
  }
  .promo-switch {
    position: relative;
    width: 40px;
    height: 22px;
    padding: 0;
    border: none;
    border-radius: 999px;
    background: var(--ui-secondary, #94a3b8);
    cursor: pointer;
    transition: background 0.15s ease;
  }
  .promo-switch .promo-switch-knob {
    position: absolute;
    top: 2px;
    left: 2px;
    width: 18px;
    height: 18px;
    border-radius: 50%;
    background: #fff;
    box-shadow: 0 1px 3px rgb(0 0 0 / 0.35);
    transition: transform 0.15s ease;
  }
  .promo-switch:hover {
    filter: brightness(1.08);
  }
  .promo-switch.on {
    background: var(--ui-primary, #2563eb);
  }
  .promo-switch.on .promo-switch-knob {
    transform: translateX(18px);
  }
  /* ---------- Troca de eixos (visual, salvo por jogo) ---------- */
  .axis-swap {
    position: relative;
    display: inline-flex;
  }
  .axis-swap-pop {
    position: absolute;
    top: calc(100% + 6px);
    left: 50%;
    transform: translateX(-50%);
    z-index: 30;
    display: flex;
    flex-direction: column;
    gap: 8px;
    min-width: 190px;
    max-width: min(260px, calc(100vw - 32px));
    padding: 10px;
    border-radius: 10px;
    background: var(--ui-card);
    color: var(--ui-text);
    border: 1px solid var(--ui-secondary);
    box-shadow: 0 6px 18px rgb(0 0 0 / 0.25);
    text-align: left;
  }
  .axis-swap-hint {
    font-size: 0.78rem;
    color: var(--ui-muted);
  }
  .axis-swap-axes {
    display: flex;
    gap: 6px;
  }
  .axis-chip {
    display: flex;
    align-items: stretch;
    flex: 1;
    min-width: 58px;
    border-radius: 6px;
    border: 1px solid var(--ui-secondary);
    overflow: hidden;
  }
  .chip-swap {
    flex: 1;
    padding: 6px 0;
    font-weight: 800;
    font-size: 0.95rem;
    border: none;
    background: var(--ui-secondary);
    color: var(--ui-text);
    cursor: pointer;
  }
  .chip-swap:hover {
    background: var(--ui-subtle);
  }
  .chip-swap.sel {
    background: var(--ui-primary, #2563eb);
    color: #fff;
  }
  .chip-letter {
    display: inline-block;
  }
  .axis-chip.flipped .chip-letter {
    transform: scaleX(-1);
  }
  .chip-flip {
    width: 22px;
    padding: 0;
    font-size: 0.8rem;
    line-height: 1;
    border: none;
    border-left: 1px solid var(--ui-secondary);
    background: transparent;
    color: var(--ui-muted);
    cursor: pointer;
  }
  .chip-flip:hover {
    background: var(--ui-subtle);
    color: var(--ui-text);
  }
  .chip-flip.on {
    background: var(--ui-primary, #2563eb);
    color: #fff;
  }
  .axis-swap-rotate {
    align-self: flex-start;
    padding: 4px 10px;
    font-size: 0.8rem;
    border-radius: 6px;
    border: 1px solid var(--ui-secondary);
    background: var(--ui-card);
    color: var(--ui-text);
    cursor: pointer;
  }
  .axis-swap-rotate:hover {
    background: var(--ui-subtle);
  }
  .axis-swap-reset {
    align-self: flex-start;
    padding: 4px 10px;
    font-size: 0.8rem;
    border-radius: 6px;
    border: 1px solid var(--ui-secondary);
    background: var(--ui-card);
    color: var(--ui-muted);
    cursor: pointer;
  }
  .axis-swap-reset:hover {
    color: var(--ui-text);
  }


  /* ---------- Modo expandido (todos os fatias) ---------- */
  .boards-outer {
    display: grid;
    gap: 8px;
  }
  .boards-col {
    display: flex;
    flex-direction: column;
    gap: 8px;
  }
  .board-slot {
    border-radius: 4px;
    padding: 2px;
  }
  .board-tag {
    display: block;
    text-align: center;
    font-size: 0.62rem;
    font-weight: 700;
    letter-spacing: 0.5px;
    color: var(--ui-muted);
    margin-bottom: 2px;
  }

  .confirm-bar {
    flex: 0 0 auto;
    align-self: center;
    padding: 12px;
    display: flex;
    flex-direction: column;
    gap: 10px;
    background: var(--ui-card);
    border: 1px solid var(--ui-secondary);
    border-radius: 10px;
  }
  .confirm-desc {
    font-size: 0.95rem;
    font-weight: 600;
    color: var(--ui-text);
    text-align: center;
  }
  .confirm-btns {
    display: flex;
    gap: 10px;
    justify-content: center;
    flex-wrap: wrap;
  }
  .confirm-btns button {
    min-width: 120px;
    font-size: 1rem;
  }
  /* Seletor de peça de promoção (barra de confirmação, quando a jogada promove). */
  .promo-pick {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 6px;
  }
  .promo-pick-btns {
    max-height: min(24dvh, 8rem);
    overflow-y: auto;
    display: flex;
    gap: 6px;
    flex-wrap: wrap;
    justify-content: center;
  }
  .promo-pick-btn {
    width: 44px;
    height: 44px;
    padding: 2px;
    display: flex;
    align-items: center;
    justify-content: center;
    border: 1px solid var(--ui-secondary);
    border-radius: 8px;
    background: var(--ui-card);
    cursor: pointer;
  }
  .promo-pick-btn .piece,
  .promo-pick-btn .piece.img {
    width: 36px;
    height: 36px;
  }
  .promo-pick-btn.on {
    border-color: var(--ui-confirm);
    box-shadow: 0 0 0 2px var(--ui-confirm);
  }
  button.confirm {
    background: var(--ui-confirm);
  }
  button.confirm:hover {
    background: var(--ui-confirm);
    filter: brightness(0.9);
  }

  @media (min-width: 768px) {
    .confirm-bar {
      flex-direction: row;
      align-items: center;
      justify-content: space-between;
    }
    .confirm-btns {
      justify-content: flex-end;
    }
  }
  @media (max-width: 767px) {
    main {
      padding-bottom: 52px;
    }
    main[data-status="active"],
    main[data-status="finished"] {
      padding: 0;
    }
  }

  /* ---------- Painel de jogadores ---------- */
  .players-panel h3 {
    margin: 0 0 4px;
    font-size: 1.05rem;
  }
  .row-actions {
    display: flex;
    gap: 2px;
    align-items: center;
  }
  .help-btn {
    padding: 1px 6px;
    font-size: 0.7rem;
    border: 1px solid var(--ui-secondary);
    border-radius: 6px;
    background: var(--ui-subtle);
    color: var(--ui-muted);
    cursor: pointer;
    font-weight: 700;
    line-height: 1;
  }
  .help-btn:hover {
    background: var(--ui-secondary);
  }
  .help-text {
    font-size: 0.85rem;
    line-height: 1.4;
    color: var(--ui-muted);
    background: var(--ui-subtle);
    border: 1px dashed var(--ui-secondary);
    border-radius: 8px;
    padding: 8px 10px;
    margin: 8px 0;
  }
  .slot-list {
    display: grid;
    gap: 6px;
    margin-top: 8px;
  }
  .player-card {
    background: var(--ui-subtle);
    border: 1px solid transparent;
    border-radius: 8px;
    padding: 6px 8px;
  }
  .player-card.open {
    border-color: var(--ui-primary);
  }
  .pc-head {
    display: flex;
    align-items: center;
    gap: 6px;
    flex-wrap: wrap;
  }
  .pc-toggle {
    width: 24px;
    height: 24px;
    padding: 0;
    font-size: 0.75rem;
    line-height: 1;
    border: 1px solid var(--ui-secondary);
    border-radius: 6px;
    background: var(--ui-card);
    color: var(--ui-muted);
    cursor: pointer;
    flex: 0 0 auto;
  }
  .pc-toggle:hover {
    background: var(--ui-secondary);
  }
  .pc-toggle[aria-expanded="true"] {
    color: var(--ui-primary);
  }
  .pc-body {
    display: grid;
    gap: 10px;
    margin-top: 8px;
    padding: 8px;
    border: 1px solid var(--ui-secondary);
    border-radius: 8px;
    background: var(--ui-card);
  }
  .pc-section h4 {
    margin: 0 0 6px;
    font-size: 0.9rem;
  }
  /* Peças de promoção (criador, pre): checkboxes com a silhueta da peça. */
  .promo-opts {
    max-height: min(36dvh, 16rem);
    overflow: auto;
    display: flex;
    gap: 8px;
    flex-wrap: wrap;
  }
  .promo-opt {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    padding: 2px 8px;
    border: 1px solid var(--ui-secondary);
    border-radius: 6px;
    background: var(--ui-card);
    cursor: pointer;
    font-size: 0.9rem;
  }
  .promo-opt input {
    margin: 0;
  }
  .promo-opt-piece {
    width: 22px;
    height: 22px;
  }
  .slot-arrow {
    width: 28px;
    height: 28px;
    padding: 0;
    font-size: 1rem;
    line-height: 1;
    border: 1px solid var(--ui-secondary);
    border-radius: 6px;
    background: var(--ui-card);
    color: var(--ui-text);
    cursor: pointer;
  }
  .slot-arrow:hover {
    background: var(--ui-secondary);
  }
  .slot-arrow:disabled {
    opacity: 0.4;
    cursor: not-allowed;
  }
  .slot-swatch {
    width: 14px;
    height: 14px;
    border-radius: 3px;
    flex: 0 0 auto;
  }
  .slot-name {
    font-weight: 600;
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .slot-turno {
    font-size: 0.8rem;
    font-weight: 700;
    color: var(--ui-muted);
    font-family: monospace;
  }
  .slot-promo {
    font-family: monospace;
    font-size: 0.85rem;
    color: var(--ui-primary);
    flex: 0 0 auto;
  }
  .slot-promo.unset {
    color: var(--ui-muted);
    font-family: system-ui, sans-serif;
    font-style: italic;
  }
  .slot-btns {
    min-width: 0;
    flex-wrap: wrap;
    display: flex;
    align-items: center;
    gap: 6px;
  }
  .slot-occupied {
    font-size: 0.8rem;
    font-weight: 600;
    color: var(--ui-muted);
  }
  .guest-form {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 4px;
  }
  .guest-form select { max-width: 100%; }
  .guest-input {
    width: 140px;
    padding: 3px 6px;
    font-size: 0.8rem;
  }
  button.tiny {
    padding: 3px 8px;
    font-size: 0.8rem;
  }
  .promo-row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
  }
  .slot-label {
    font-size: 0.85rem;
    font-weight: 600;
    color: var(--ui-muted);
  }
  .promo-row select,
  .promo-row input {
    width: auto;
    flex: 0 0 auto;
    min-width: 70px;
  }
  .swatch {
    display: inline-block;
    width: 12px;
    height: 12px;
    border-radius: 3px;
    vertical-align: middle;
    margin-right: 4px;
  }

  /* ---------- Modelos de tabuleiro ---------- */
  .tpl-management {
    margin-top: 8px;
    font-size: 0.85rem;
  }
  .tpl-management summary { cursor: pointer; }
  .tpl-management ul {
    list-style: none;
    padding: 0;
    margin: 4px 0 0;
  }
  .tpl-chip {
    display: inline-flex;
    align-items: center;
    gap: 2px;
    padding: 2px 4px 2px 8px;
    border-radius: 10px;
    background: var(--ui-subtle);
    font-size: 0.8rem;
    font-weight: 600;
  }
  .tpl-del, .tpl-favorite {
    padding: 0 5px;
    font-size: 0.72rem;
    line-height: 1.4;
    border: none;
    border-radius: 5px;
    background: transparent;
    color: var(--ui-muted);
    cursor: pointer;
  }
  .tpl-del:hover {
    color: var(--ui-danger);
    background: var(--ui-secondary);
  }
  .tpl-save {
    display: grid;
    gap: 6px;
    margin-top: 12px;
    padding: 10px;
    border: 1px solid var(--ui-secondary);
    border-radius: 8px;
    background: var(--ui-subtle);
  }
  .tpl-scope {
    display: flex;
    gap: 6px;
    flex-wrap: wrap;
  }
  .tpl-scope button {
    width: auto;
  }
  .pw-overlay {
    position: fixed;
    inset: 0;
    background: rgba(0, 0, 0, 0.5);
    display: flex;
    align-items: center;
    justify-content: center;
    z-index: 100;
  }
  .pw-modal {
    background: var(--ui-card);
    color: var(--ui-text);
    border-radius: 10px;
    padding: 16px 18px;
    box-shadow: 0 4px 16px rgba(0, 0, 0, 0.25);
    width: min(420px, calc(100vw - 32px));
  }
  .pw-modal h2 {
    margin-top: 0;
  }
  .pw-modal form {
    display: grid;
    gap: 6px;
  }
  .pw-modal .btns {
    justify-content: flex-end;
  }
  .choice-inline {
    display: flex;
    gap: 8px;
    align-items: center;
  }
  .choice-inline input {
    width: auto;
    margin: 0;
  }
  .board-guide {
    display: flex;
    gap: 10px;
    flex-wrap: wrap;
    color: var(--ui-text);
    font-size: .82rem;
    padding: 2px 4px;
    margin-inline-end: auto;
  }
  .duck-instruction {
    color: var(--ui-text);
    font-weight: 600;
  }
  .cell.duck-target {
    box-shadow: inset 0 0 0 2px #be7b18;
  }
  .cell:focus-visible {
    outline: 2px solid var(--ui-primary);
    outline-offset: -2px;
    z-index: 2;
  }
  .move-markers .cell:is(.move, .cap, .duck-target)::after {
    content: "";
    position: absolute;
    pointer-events: none;
    border-radius: 50%;
  }
  .move-markers .cell:is(.move, .duck-target)::after {
    width: 25%;
    aspect-ratio: 1;
    background: #1118278a;
  }
  .move-markers .cell.cap::after {
    inset: 5%;
    border: 2px solid #111827a8;
  }
  .game-filters {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    gap: 8px;
    margin: 10px 0;
  }
  .game-filters label, .piece-search {
    display: grid;
    gap: 4px;
  }
  .game-filters input, .game-filters select, .piece-search input {
    width: 100%;
    box-sizing: border-box;
    min-width: 0;
  }
  .clear-filters { justify-self: start; }
  .piece-catalog-filters {
    display: grid;
    grid-template-columns: minmax(0, 1fr) minmax(0, .75fr);
    gap: 8px;
  }
  .piece-catalog-filters select { width: 100%; min-width: 0; box-sizing: border-box; }
  .piece-catalog-filters .piece-search > label { margin: 0; }
  .variant-token {
    display: grid;
    place-items: center;
    aspect-ratio: 1;
    border-radius: 28%;
    line-height: 1;
    font-weight: 800;
    background: #182238;
    color: var(--token-color, #e5e7eb);
    border: 2px solid currentColor;
    box-sizing: border-box;
    user-select: none;
  }
  .cell { container-type: inline-size; }
  .cell .variant-token {
    width: 78%;
    font-size: clamp(.3rem, 31cqw, 1.2rem);
    border-width: max(1px, .08em);
  }
  .catalog-token { width: 27px; font-size: .65rem; }
  .piece-catalog {
    display: grid;
    overflow: auto;
    max-height: min(48dvh, 28rem);
    padding: 2px;
    scrollbar-gutter: stable;
    grid-template-columns: repeat(auto-fill, minmax(98px, 1fr));
    gap: 6px;
    margin: 8px 0 16px;
  }
  .piece-catalog button {
    min-width: 0;
    width: 100%;
    display: grid;
    justify-items: center;
    gap: 4px;
    font-size: .8rem;
    padding: 6px 3px;
  }
  .piece-icon, .wall-icon {
    display: block;
    width: 27px;
    height: 27px;
    background: currentColor;
    mask: var(--piece-img) center / contain no-repeat;
  }
  .wall-icon {
    mask: none;
    border-radius: 4px;
    transform: scale(.65);
  }
  .modern-ui h1 {
    font-size: clamp(1.45rem, 3vw, 2.1rem);
    letter-spacing: -.04em;
    margin-bottom: 18px;
  }
  .modern-ui .setup {
    border-color: color-mix(in srgb, var(--ui-muted) 25%, var(--ui-card));
    border-radius: 16px;
    box-shadow: 0 8px 24px color-mix(in srgb, var(--ui-text) 6%, transparent);
  }
  .modern-ui .create-panel > :is(input, select) {
    box-sizing: border-box;
    background: var(--ui-card);
    color: var(--ui-text);
    border-radius: 8px;
  }
  .modern-ui .create-panel h2 { margin-top: 0; }
  .modern-ui .game-item {
    border-radius: 12px;
    background: color-mix(in srgb, var(--ui-subtle) 42%, var(--ui-card));
  }
  .modern-ui .game-item:hover {
    background: color-mix(in srgb, var(--ui-primary) 6%, var(--ui-card));
  }
  .modern-ui .game-item.gi-mine-turn {
    border-inline-start: 4px solid var(--ui-confirm);
  }
  .modern-ui .board-controls {
    border-radius: 12px;
    background: color-mix(in srgb, var(--ui-subtle) 55%, var(--ui-card));
    padding: 4px;
  }
  .modern-ui .confirm-bar { border-radius: 12px; }
  .modern-ui .home-sections > .message { margin-inline: 12px; }
  @media (min-width: 960px) {
    main.modern-ui:not(.game-open) { max-width: 1200px; padding-inline: 24px; }
    .modern-ui .home-sections {
      display: grid;
      grid-template-columns: minmax(290px, 370px) minmax(0, 1fr);
      align-items: start;
      gap: 12px 20px;
    }
    .modern-ui .create-panel { grid-column: 1; grid-row: 1; }
    .modern-ui .games-panel { grid-column: 2; grid-row: 1 / span 2; }
    .modern-ui .home-sections > .message { grid-column: 1; }
  }
  .game-shell.with-game-dock[data-mode="landscape"]:not([data-status="pre"]) {
    grid-template-columns: minmax(145px, 13vw) minmax(0, 1fr) clamp(270px, 23vw, 400px);
    max-width: 1920px;
    margin-inline: auto;
  }
  .game-shell.with-game-dock:not([data-status="pre"]) .status-strip { width: 100%; }
  .game-dock {
    grid-column: 3;
    grid-row: 1 / 3;
    display: flex;
    flex-direction: column;
    min-width: 0;
    min-height: 0;
    color: var(--ui-text);
    background: var(--ui-card);
    border: 1px solid var(--ui-secondary);
    border-radius: 14px;
    overflow: hidden;
  }
  .game-panel-tabs, .mobile-game-nav {
    display: grid;
    grid-auto-flow: column;
    grid-auto-columns: 1fr;
    gap: 4px;
    padding: 6px;
    background: var(--ui-subtle);
  }
  .game-panel-tabs button, .mobile-game-nav button {
    color: var(--ui-text);
    background: var(--ui-card);
    font-size: .85rem;
    font-weight: 600;
  }
  .game-panel-tabs button[aria-pressed="true"] {
    color: var(--ui-primary);
    box-shadow: inset 0 -2px var(--ui-primary);
  }
  .mobile-game-dock {
    display: grid;
    flex: 0 0 auto;
    gap: 4px;
    margin: 0 12px 4px;
  }
  .mobile-game-dock .compact-replay {
    justify-self: center;
    margin-inline-end: 0;
  }
  .mobile-game-nav { border-radius: 12px; }
  .mobile-game-nav button { min-height: 42px; padding-inline: 4px; }
  .mobile-game-tools .strip-clocks {
    order: 3;
    flex: 1 1 100%;
    flex-wrap: nowrap;
    overflow-x: auto;
    justify-content: flex-start;
  }
  .mobile-game-tools .clock { flex: 0 0 max(120px, calc((100% - 8px) / 2)); }
  .mobile-game-tools .clock-name {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .mobile-game-tools .clock strong { flex-shrink: 0; }
  .game-shell.with-game-dock[data-mode="landscape"]:not([data-status="pre"]) .status-strip {
    justify-content: flex-start;
    overflow-y: auto;
  }
  .status-strip .clock { box-sizing: border-box; }
  .game-shell.mobile-game-tools {
    padding-bottom: calc(var(--appbar-h, 52px) + env(safe-area-inset-bottom));
  }
  .panel-players { display: grid; gap: 4px; }
  .panel-players > div {
    display: flex;
    gap: 7px;
    align-items: center;
    padding: 5px 7px;
    border-radius: 6px;
    overflow-wrap: anywhere;
  }
  .panel-players .panel-current { background: var(--ui-subtle); }
  .panel-players small { margin-inline-start: auto; }
  .history-link {
    width: 100%;
    background: transparent;
    color: var(--ui-text);
    text-align: start;
    font: inherit;
    overflow-wrap: anywhere;
  }
  .history-link:hover, .history-link[aria-current="step"] { background: var(--ui-subtle); }
  .history-link[aria-current="step"] { border-inline-start: 2px solid var(--ui-primary); }
  .compact-replay { border: 0; margin-inline-end: auto; }
  .replay-live {
    display: inline-flex;
    gap: 6px;
    align-items: center;
    padding: 4px 6px;
    background: var(--ui-subtle);
    color: var(--ui-text);
    font-size: .75rem;
  }
  .replay-live:hover { background: var(--ui-secondary); }
  @media (prefers-reduced-motion: reduce) {
    .drawer { animation: none; }
  }
</style>

{#snippet setupModePicker()}
  <div class="setup-mode" role="group" aria-label="Modo de configuração">
    <button type="button" class="secondary" aria-pressed={!advancedMode} on:click={() => setAdvancedMode(false)}>Básico</button>
    <button type="button" class="secondary" aria-pressed={advancedMode} on:click={() => setAdvancedMode(true)}>Avançado</button>
  </div>
{/snippet}

<main class:modern-ui={theme.settings.modernInterface} class:move-markers={theme.settings.moveMarkers} class:active-view={game?.status === "active"} class:game-open={game !== null} data-status={game?.status ?? 'home'}>
  <h1>Xadrez n-dimensional</h1>
  {#if !user}
    {#if android}<AndroidApkUpdate />{/if}
    <div class="public-help">
      <button class="secondary" on:click={() => pieceHelp.open()}>Ajuda das peças</button>
      {#if android}
        <button class="secondary" on:click={() => android.openOptions()}>Servidor, bots e avisos</button>
      {/if}
    </div>
  {/if}

  {#if booting}
    <div class="setup auth">
      <p class="hint">Carregando…</p>
    </div>
  {:else if user === null}
    {#if offline}
      <div class="setup auth offline">
        <h2>Servidor fora do ar</h2>
        <p class="hint">Sua sessão está preservada. Não consegui falar com o servidor agora.</p>
        <div class="btns">
          <button on:click={retryBoot}>Tentar de novo</button>
        </div>
      </div>
    {:else}
      <div class="setup auth">
        <h2>{authMode === "login" ? "Fazer login" : "Criar conta"}</h2>
        {#if authMode === "login"}
          <p class="hint">Entre com sua conta. Não tem uma? Crie abaixo.</p>
        {:else}
          <p class="hint">Crie sua conta com nome único e senha.</p>
        {/if}

        <form class="form" on:submit={onAuthSubmit}>
          <label for="auth-name">Nome</label>
          <input
            id="auth-name"
            bind:value={authName}
            placeholder="ex.: kevin"
            autocomplete="username"
          />

          <label for="auth-password">Senha</label>
          <input
            id="auth-password"
            type="password"
            bind:value={authPassword}
            placeholder="mínimo de 6 caracteres"
            autocomplete={authMode === "login" ? "current-password" : "new-password"}
          />

          {#if authMode === "register"}
            <label for="auth-confirm">Confirmar senha</label>
            <input
              id="auth-confirm"
              type="password"
              bind:value={authConfirm}
              placeholder="repete a senha"
              autocomplete="new-password"
            />
          {/if}

          <div class="btns">
            <button type="submit" disabled={authLoading}>
              {authMode === "login" ? "Entrar" : "Criar conta"}
            </button>
            <button class="secondary" type="button" on:click={toggleAuthMode}>
              {authMode === "login"
                ? "Não tem conta? Criar conta"
                : "Já tem conta? Entrar"}
            </button>
          </div>
        </form>

        {#if authError}
          <div class="message error">{authError}</div>
        {/if}
      </div>
    {/if}
  {:else}
    {#if game && myInvitations.length > 0}
      <button class="pending-invites" on:click={backToHome}>
        📨 {myInvitations.length === 1 ? "1 convite pendente" : myInvitations.length + " convites pendentes"}
        {#if invitationAlert}<span role="status">{invitationAlert}</span>{/if}
      </button>
    {/if}
    {#if game === null}
      {#if myInvitations.length > 0}
        <div class="invites-hero">
          <div class="invites-hero-head" role="status">
            <span class="invites-hero-icon">📨</span>
            <h3>
              {myInvitations.length === 1
                ? "Você tem um convite pendente"
                : `Você tem ${myInvitations.length} convites pendentes`}
            </h3>
          </div>
          {#each myInvitations as inv (inv.id)}
            <div class="invite-card">
              <div class="invite-card-main">
                <div class="invite-card-title">{inv.gameName}</div>
                <div class="invite-card-meta">
                  {#if advancedMode}
                    {inv.d}D · {inv.sizes.join("×")} · {inv.numPlayers} jogadores · vaga {inv.slot + 1}
                    <span class="invite-card-sep">·</span> {timeAgo(inv.invitedAt)}
                    <span class="invite-card-sep">·</span>
                  {/if}
                  Convite de {inv.creatorName}{#if inv.scheduledAt} · {scheduleLabel(inv.scheduledAt)}{/if}
                </div>
              </div>
              <div class="invite-card-actions">
                <button on:click={() => acceptInvitation(inv)} disabled={loading}>
                  ✓ Aceitar
                </button>
                <button class="secondary" on:click={() => void selectGame(inv.gameId)}>
                  Ver jogo
                </button>
              </div>
            </div>
          {/each}
        </div>
      {/if}

      {#if !android && invitationPermission === "default"}
        <div class="btns">
          <button class="tiny secondary" on:click={enableInvitationNotifications}>Ativar notificações de convites</button>
        </div>
      {/if}
      <nav class="btns" aria-label="Área de jogo">
        <button class="secondary" aria-current={!championshipsPage ? "page" : undefined} on:click={() => showChampionships(false)}>Partidas avulsas</button>
        <button class="secondary" aria-current={championshipsPage ? "page" : undefined} on:click={() => showChampionships(true)}>Campeonatos</button>
      </nav>
      {#if championshipsPage}
      <section class="setup championship-panel">
        <h2>Campeonatos</h2>
        <form class="btns" on:submit|preventDefault={addChampionship}>
          <input aria-label="Nome do campeonato" placeholder="Nome do campeonato" maxlength="80" required bind:value={championshipName} />
          <label class="championship-scoring">
            Partidas por pontuação
            <select bind:value={championshipScore}>
              {#each Object.entries(championshipScoring) as [id, label]}
                <option value={id}>{label}</option>
              {/each}
            </select>
          </label>
          <button disabled={loading || !championshipName.trim()}>Criar campeonato</button>
        </form>
        {#each championships as championship (championship.id)}
          {@const manages = championship.creatorId === user.id || isAdmin(user)}
          {@const canCancel = championship.status === "pre"}
          {@const canDelete = isAdmin(user) || (manages && championship.status !== "active")}
          {@const hideFinished = hiddenFinishedChampionships.has(championship.id)}
          {@const groups = championshipMatchGroups(championship.matches, hideFinished)}
          <details id={"championship-" + championship.id} open={openChampionships.has(championship.id)}
            on:toggle={event => setChampionshipOpen(championship.id, event.currentTarget.open)}>
            <summary>{championship.name} · {championship.cancelledAt ? "Cancelado" : statusLabel(championship.status)} · {championship.matches.length} {championship.matches.length === 1 ? "partida" : "partidas"}</summary>
            {#if canDelete}
              <button class="tiny danger" disabled={loading} on:click={() => deleteChampionship(championship)}>Excluir campeonato</button>
            {/if}
            {#if championship.cancelledAt}
              <p>Cancelado em {scheduleLabel(championship.cancelledAt)}.</p>
            {:else}
            {#if manages}
              <div class="btns">
                {#if championship.model}
                  <button class="tiny secondary" on:click={() => selectGame(championship.model!.id)}>Editar partida modelo</button>
                  <button class="tiny" on:click={() => openFixtureForm(championship.id)}>Montar partidas</button>
                {:else}
                  <button class="tiny" on:click={() => createChampionshipModel(championship.id)}>Configurar partida modelo</button>
                {/if}
                {#if canCancel}<button class="tiny danger" on:click={() => cancelChampionship(championship)}>Cancelar campeonato</button>{/if}
              </div>
              {#if championship.model?.blocker}<p class="hint">{championship.model.blocker}</p>{/if}
            {/if}
            {#if manages && canCancel}
              <label class="championship-scoring">
                Partidas por pontuação em {championship.name}
                <select value={championship.scoring} disabled={loading}
                  on:change={event => saveChampionshipScoring(championship.id, event.currentTarget.value as ChampionshipScoring)}>
                  {#each Object.entries(championshipScoring) as [id, label]}
                    <option value={id}>{label}</option>
                  {/each}
                </select>
              </label>
            {:else}
              <p class="hint">{championshipScoring[championship.scoring]} nas partidas por pontuação.</p>
            {/if}
            {#if manages && canCancel}
              <ReserveBotForm config={championship.reserveBot} busy={loading} championship
                stockfishAvailable={stockfishRuntime && championship.stockfishAvailable === true}
                save={config => saveReserveBot(config, championship.id)} />
            {:else if championship.reserveBot}
              <p class="hint">Bot reserva do campeonato · {BOT_LEVELS[championship.reserveBot.level].label}</p>
            {/if}
            <div class="match-schedule">
              <strong>Prazo para entrar na partida</strong>
              <p class="hint">
                {championship.noShowMinutes === null ? "Desativado" : championship.noShowMinutes === undefined
                  ? `Automático${championship.defaultNoShowMs === undefined ? "" : ` · ${fmtCompact(championship.defaultNoShowMs)} no modelo atual`}`
                  : fmtCompact(championship.noShowMinutes * 60_000)}.
                Quem faltar após o prazo é substituído. Se ninguém entrar, a partida é cancelada sem pontos.
              </p>
              {#if manages}
                {@const minutes = championship.noShowMinutes}
                {@const unit = minutes && minutes % 60 ? 1 : 60}
                <form class="btns" on:submit|preventDefault={event => {
                  const data = new FormData(event.currentTarget);
                  return saveNoShow(championship.id, Number(data.get("duration")) * Number(data.get("unit")));
                }}>
                  <label>Prazo personalizado
                    <input name="duration" type="number" min="1" max="43200" step="1" required
                      value={minutes ? minutes / unit : ""} disabled={loading} />
                  </label>
                  <label>Unidade
                    <select name="unit" value={unit} disabled={loading}>
                      <option value={1}>Minutos</option>
                      <option value={60}>Horas</option>
                      <option value={1440}>Dias</option>
                    </select>
                  </label>
                  <button class="tiny" disabled={loading}>Salvar prazo</button>
                  {#if championship.noShowMinutes !== undefined}
                    <button type="button" class="tiny secondary" disabled={loading} on:click={() => saveNoShow(championship.id, "auto")}>Usar prazo automático</button>
                  {/if}
                  {#if championship.noShowMinutes !== null}
                    <button type="button" class="tiny secondary" disabled={loading} on:click={() => saveNoShow(championship.id, null)}>Desativar prazo</button>
                  {/if}
                </form>
              {/if}
            </div>
            {#if manages && fixturesChampionshipId === championship.id && championship.model}
              {@const count = fixtureCount(roster.length, championship.model.seats, fixtureMode)}
              <form class="championship-fixtures" on:submit|preventDefault={() => generateFixtures(championship)}>
                <label>Formato
                  <select bind:value={fixtureMode}>
                    <option value="single">Uma partida</option>
                    <option value="permutations">Todas as permutações</option>
                    <option value="elimination">Chave eliminatória</option>
                  </select>
                </label>
                {#if fixtureMode === "permutations"}
                  <p class="hint">Cada atribuição de jogadores às vagas vai aparecer uma vez. Cada conta joga o mesmo número de vezes em cada posição.</p>
                {:else if fixtureMode === "elimination"}
                  <p class="hint">O sorteio monta a chave. Um vencedor avança por partida. Empates geram um desempate.</p>
                {/if}
                <fieldset>
                  <legend>Jogadores · {roster.length} selecionados · {championship.model.seats} vagas por partida</legend>
                  <input type="search" aria-label="Buscar conta para convidar" placeholder="Buscar conta" bind:value={rosterSearch} />
                  <div class="championship-roster">
                    {#each championshipUsers.filter(account => roster.includes(account.id) || searchText(account.name).includes(searchText(rosterSearch))) as account (account.id)}
                      <label><input type="checkbox" bind:group={roster} value={account.id} /> {account.name}</label>
                    {/each}
                  </div>
                </fieldset>
                <label>Início da primeira partida, se quiser agendar <input type="datetime-local" bind:value={scheduleDraft} /></label>
                <p class="hint">O campeonato ocupa primeiro todos os jogadores disponíveis. As próximas partidas são criadas assim que houver vagas livres, com um convite por jogador de cada vez.</p>
                {#if count > 512}
                  <p class="hint">O lote ultrapassa 512 partidas. Reduza o número de jogadores ou escolha a chave eliminatória.</p>
                {:else if fixtureMode === "elimination" && roster.length >= championship.model.seats && !count}
                  <p class="hint">Para formar partidas completas, escolha 1 + um múltiplo de {championship.model.seats - 1} jogadores.</p>
                {/if}
                <div class="btns">
                  <button disabled={loading || !!championship.model.blocker || !count || count > 512}>
                    {fixtureMode === "single" ? "Criar partida" : count && count <= 512 ? "Montar tabela de " + count + " partidas" : "Montar tabela"}
                  </button>
                  <button type="button" class="secondary" on:click={() => { fixturesChampionshipId = ""; }}>Fechar</button>
                </div>
              </form>
            {/if}
            {#if championship.queuedMatches}
              <p class="hint">{championship.queuedMatches === 1 ? "Uma partida na fila" : championship.queuedMatches + " partidas na fila"} · aguardando jogadores livres</p>
            {/if}
            <section class="championship-match-list" aria-label="Partidas de {championship.name}">
              <div class="championship-match-toolbar">
                <h3>Partidas</h3>
                {#if championship.matches.some(match => match.status === "finished")}
                  <button class="tiny secondary" type="button" on:click={() => toggleFinishedMatches(championship.id)}>
                    {hideFinished ? "Mostrar finalizadas" : "Ocultar finalizadas"}
                  </button>
                {/if}
              </div>
              {#each groups as group (group.round)}
                {#if group.round}<h4 class="championship-round">Rodada {group.round}</h4>{/if}
                <div class="championship-match-grid">
                  {#each group.matches as match (match.id)}
                    <article class="championship-match" data-status={match.cancelledAt ? "cancelled" : match.status}>
                      <div class="championship-match-head">
                        <h5>{match.name}</h5>
                        <span class="championship-match-status">
                          {match.cancelledAt ? "Cancelada" : match.status === "pre"
                            ? match.scheduledAt ? "Agendada" : "Não iniciada"
                            : match.status === "active" ? "Em andamento" : "Finalizada"}
                        </span>
                      </div>
                      <p class="championship-match-players">{match.players.map(name => name ?? "A definir").join(" × ")}</p>
                      <p class="championship-match-meta">
                        {match.scoring ? "Por pontuação" : "Por vitória"}
                        {#if match.scheduledAt} · <time datetime={match.scheduledAt}>{scheduleLabel(match.scheduledAt)}</time>{/if}
                      </p>
                      {#if match.cancelledAt}
                        <p class="championship-match-meta">{match.cancelReason === "absence" ? "Ninguém entrou no prazo. Sem pontuação." : "Sem pontuação"}</p>
                      {:else if match.winner}
                        <p>Venceu {match.winner}</p>
                      {/if}
                      {#if match.advances}
                        <p>{match.round && championship.matches.some(other => (other.round ?? 0) > match.round!)
                          ? "Avançou" : "Campeão"} · {match.advances}</p>
                      {/if}
                      {#if match.scheduleBlocker}<p class="hint">{match.scheduleBlocker}</p>{/if}
                      <div class="btns">
                        <button class="tiny secondary" on:click={() => selectGame(match.id)} aria-label={"Abrir " + match.name}>Abrir partida</button>
                        {#if manages}
                          {#each match.reserveVacancies ?? [] as slot (slot)}
                            <button class="tiny secondary" disabled={loading} on:click={() => callReserve(match.id, slot, !!match.players[slot])}>
                              Chamar reserva para a vaga {slot + 1}
                            </button>
                          {/each}
                          {#if match.cancelReserveSlot !== undefined}
                            <button class="tiny danger" disabled={loading} on:click={() => cancelReserveMatch(match.id, match.cancelReserveSlot!)}>
                              Cancelar partida
                            </button>
                          {/if}
                        {/if}
                      </div>
                    </article>
                  {/each}
                </div>
              {:else}
                <p class="hint">{hideFinished ? "Nenhuma partida em andamento ou a iniciar." : "Nenhuma partida criada."}</p>
              {/each}
            </section>
            {#if championship.standings.length}
              <table>
                <caption>Classificação de {championship.name}</caption>
                <thead><tr><th scope="col">Jogador</th><th scope="col">Concluídas</th><th scope="col">Tempo esgotado</th><th scope="col">Pontos</th></tr></thead>
                <tbody>
                  {#each championship.standings as standing (standing.id)}
                    <tr><th scope="row">{standing.name}</th><td>{standing.played}</td><td>{standing.timeouts}</td><td>{formatScore(standing.points)}</td></tr>
                  {/each}
                </tbody>
              </table>
              <p class="hint">Nas partidas decididas pelo resultado, vitória vale 1 e empate vale ½. Esgotar o tempo zera a partida para aquele jogador.</p>
            {/if}
            {/if}
          </details>
        {/each}
      </section>
      {/if}
      <div class:home-sections={!championshipsPage}>
      {#if !championshipsPage || championshipDraftId}
      <div class="setup create-panel" bind:this={createPanel}>
        {#if championshipDraftId}
          <div class="match-schedule">
            <strong>Partida modelo de {championships.find(c => c.id === championshipDraftId)?.name}</strong>
            <button class="tiny secondary" on:click={() => { championshipDraftId = ""; }}>Fechar configuração do modelo</button>
          </div>
        {/if}
        <div class="setup-mode-row">
          <h2>{championshipDraftId ? "Configurar modelo" : "Nova partida avulsa"}</h2>
          {@render setupModePicker()}
        </div>

        {#if !advancedMode}
          <form class="basic-create" on:submit|preventDefault={createBasicGame}>
            <label for="basic-model">Modelo</label>
            <select id="basic-model" bind:value={basicModel} disabled={loading}>
              <option value="standard">2D · Clássico 8×8</option>
              <option value="chess960">2D · Xadrez 960</option>
              {#each basicTemplates as model (model.id)}
                <option value={model.id}>{basicTemplateLabels[model.id]}</option>
              {/each}
            </select>
            <button type="submit" disabled={loading}>{championshipDraftId ? "Criar partida modelo" : "Criar jogo"}</button>
          </form>
        {:else}
        {#if allTemplates.length > 0}
          <label for="template">Modelo (opcional)</label>
          <p class="hint" id="choose-model-hint">A forma mais fácil de criar um jogo é escolher um modelo e clicar em Criar jogo.</p>
          <select
            id="template"
            aria-describedby="choose-model-hint"
            value={selectedTemplateId ?? ""}
            on:change={onTemplateSelect}
          >
            <option value="">— sem modelo —</option>
            {#each templateGroups as group (group.label)}
              <optgroup label={group.label}>
                {#each group.items as t (t.id)}
                  <option value={t.id}>{templateFavorites.has(t.id) ? "★ " : ""}{t.name}</option>
                {/each}
              </optgroup>
            {/each}
          </select>
          {#if selectedTemplate}
            <p class="hint">{templateSummary(selectedTemplate)}</p>
          {/if}
          <details class="tpl-management">
            <summary>Gerenciar modelos</summary>
            {#each templateGroups as group (group.label)}
              <details class="tpl-management">
                <summary>{group.label}</summary>
                <ul>
                  {#each group.items as t (t.id)}
                    <li class="tpl-chip">
                      <button class="tpl-favorite" type="button" aria-pressed={templateFavorites.has(t.id)}
                        title={templateFavorites.has(t.id) ? "Remover dos favoritos" : "Favoritar modelo"}
                        aria-label="Favoritar modelo {t.name}" on:click={() => toggleTemplateFavorite(t.id)}
                      >{templateFavorites.has(t.id) ? "★" : "☆"}</button>
                      {t.name}
                      {#if deletableTemplateIds.has(t.id)}
                        <button class="tpl-del" type="button" title="Excluir modelo"
                          aria-label="Excluir modelo {t.name}" on:click={() => deleteTemplate(t)} disabled={loading}
                        >✕</button>
                      {/if}
                    </li>
                  {/each}
                </ul>
              </details>
            {/each}
          </details>
        {/if}

        <label for="dimensions">Dimensões</label>
        <select
          id="dimensions"
          value={setupDimensions}
          on:change={onDimensionSelect}
        >
          <option value="2">2D</option>
          <option value="3">3D</option>
          <option value="4">4D</option>
        </select>

        <label for="sizes">Tamanhos das dimensões (separados por vírgula)</label>
        <input id="sizes" value={setupSizes} on:input={onSizeInput} placeholder="8,8" />

        <label for="num-players">Jogadores (2 a 24)</label>
        <select
          id="num-players"
          value={setupNumPlayers}
          on:change={onPlayerCountSelect}
          disabled={!!selectedTemplate?.preset}
        >
          {#each range(23) as i}
            <option value={String(i + 2)}>{i + 2}</option>
          {/each}
        </select>
        {#if selectedTemplate?.numPlayers && selectedTemplate.numPlayers !== Number(setupNumPlayers)}
          <p class="hint">O tabuleiro mantém o tamanho e as paredes do modelo. As peças das vagas removidas saem. Configure as novas vagas e edite as peças depois de criar o jogo.</p>
        {/if}

        <h3>Tempo</h3>
        <TimeControlPicker
          value={setupTime}
          on:change={(e) => (setupTime = e.detail)}
        />

        <h3>Regras</h3>
        <label class="choice-inline">
          <input type="checkbox" bind:checked={setupDuck} />
          Modo Pato
        </label>
        {#if setupDuck}
          <p class="hint">{duckRulesSummary(Number(setupNumPlayers))}</p>
          {#if Number(setupNumPlayers) >= 3}
            <RulesPicker duckChess value={setupRules}
              on:change={(e) => (setupRules = { ...setupRules, pieceFate: e.detail.pieceFate })} />
          {/if}
        {:else if Number(setupNumPlayers) >= 3}
          <RulesPicker value={setupRules} on:change={(e) => (setupRules = e.detail)} />
        {:else}
          <p class="hint">Com dois jogadores, a partida clássica termina em xeque-mate ou empate por afogamento.</p>
        {/if}

        <div class="btns">
          <button on:click={() => createGame()} disabled={loading || !validTimeControl(setupTime)}>
            Criar jogo
          </button>
          <button class="secondary" on:click={() => createGame("standard")} disabled={loading || !validTimeControl(setupTime)}>
            Padrão 8x8
          </button>
          <button class="secondary" on:click={() => createGame("duck")} disabled={loading || !validTimeControl(setupTime)}>Pato 8×8</button>
          {#each Object.entries(RANDOM_2D_PRESETS) as [preset, { name }] (preset)}
            <button class="secondary" on:click={() => createGame(preset as Random2DPreset)} disabled={loading || !validTimeControl(setupTime)}>{name}</button>
          {/each}
        </div>
        {/if}
      </div>
      {/if}

      {#if message}
        <div class="message" role="status">{message}</div>
      {/if}
      {#if error}
        <div class="message error">{error}</div>
      {/if}

      {#if !championshipsPage}
      <div class="setup games-panel">
        <div class="list-sort-row">
          <h2>Partidas avulsas</h2>
          {#if advancedMode}
          <label class="sort-label" for="sort-mode">Ordenar por</label>
          <select
            id="sort-mode"
            class="sort-select"
            value={listSort}
            on:change={(e) =>
              setListSort((e.currentTarget as HTMLSelectElement).value as SortMode)}
          >
            <option value="mine">Meus jogos (sua vez primeiro)</option>
            <option value="created-desc">Criação: mais recentes</option>
            <option value="created-asc">Criação: mais antigas</option>
            <option value="recent">Atividade recente</option>
          </select>
          {/if}
        </div>
        {#if advancedMode && theme.settings.gameFilters}
          <div class="game-filters">
            <label>
              <span>Buscar jogo</span>
              <input type="search" placeholder="Nome, criador ou jogador" bind:value={gameSearch} />
            </label>
            <label>
              <span>Situação</span>
              <select bind:value={gameStatusFilter}>
                <option value="all">Todas</option>
                <option value="pre">Em preparação</option>
                <option value="active">Em andamento</option>
                <option value="finished">Finalizados</option>
              </select>
            </label>
          </div>
        {/if}
        {#if standaloneGames.length === 0}
          <p>Nenhum jogo por enquanto. Crie um!</p>
        {:else}
          <div class="list">
            {#each filteredGames as g (g.id)}
              <article
                class="game-item {isParticipant(g) ? 'gi-mine' : ''} {isTheirTurn(g) ? 'gi-mine-turn' : ''}"
                role="link"
                tabindex="0"
                aria-label="Abrir {g.name}"
                on:click={() => selectGame(g.id)}
                on:keydown={(e) => {
                  if (e.target === e.currentTarget && (e.key === "Enter" || e.key === " ")) {
                    e.preventDefault();
                    void selectGame(g.id);
                  }
                }}
              >
                <div class="gi-head">
                  <span class="gi-name">{g.name}</span>
                  {#if isTheirTurn(g)}
                    <span class="gi-badge gi-turn">{currentIsGuest(g) ? `👤 vez de ${turnPlayerName(g)} (convidado)` : "⚡ sua vez!"}</span>
                  {:else if isParticipant(g)}
                    <span class="gi-badge gi-you">você</span>
                  {/if}
                  <span class="badge badge-{g.status}">
                    {statusLabel(g.status)}
                  </span>
                </div>

                {#if advancedMode && g.status === "active"}
                  <div class="gi-turn-line">
                    <span class="slot-swatch" style="background:{playerColor(g.id, g.currentPlayer, g.playerColors)}"></span>
                    {#if isTheirTurn(g) && !currentIsGuest(g)}
                      você
                    {:else}
                      {turnPlayerName(g)}
                      {#if isTheirTurn(g)} (convidado){/if}
                    {/if}
                    joga agora
                  </div>
                {/if}

                {#if g.status === "finished" && resultShort(g)}
                  <div class="gi-result">{resultShort(g)}</div>
                {/if}

                <div class="gi-meta" class:gi-meta-3={advancedMode}>
                  <span class="gi-config">{g.d}D · {g.sizes.join(" × ")}{advancedMode ? " · " + (timeControlLabel(g.time.control) || "sem tempo") : ""}{rulesLabel(g) ? " · " + rulesLabel(g) : ""}</span>
                  <span>por {g.creator.name}</span>
                  {#if advancedMode}<span class="gi-time">{timeAgo(lastActivity(g))}</span>{/if}
                </div>

                {#if g.status !== "finished" && (advancedMode || g.status === "pre")}
                  <div class="gi-players">
                    <span class="gi-count">{g.players.filter((p) => p.registered).length}/{g.numPlayers}{advancedMode ? "" : " jogadores"}</span>
                    {#if advancedMode}
                      {#each g.players.filter((p) => p.registered) as p (p.id)}
                        <span class="gi-chip">
                          <span class="slot-swatch" style="background:{playerColor(g.id, p.id, g.playerColors)}"></span>
                          {p.botLevel ? "🤖 " : p.guest ? "👤 " : ""}{p.name}
                        </span>
                      {/each}
                    {/if}
                  </div>
                {/if}
              </article>
            {:else}
              <p>Nenhum jogo corresponde à busca.</p>
              <button class="secondary clear-filters" on:click={() => { gameSearch = ""; gameStatusFilter = "all"; }}>Limpar filtros</button>
            {/each}
          </div>
        {/if}
      </div>
      {/if}
      </div>
    {:else}
      {#snippet boardCell(col: number, row: number, s2: number | null, s3: number | null, inExpanded: boolean)}
        {@const pos = cellCoordsAt(col, row, s2, s3, axisOrder, flipRev)}
        {@const key = pos.join("_")}
        {@const piece = displayCells[key]}
        {@const mark = promoMarks?.get(key)}
        {@const coords = inExpanded ? theme.coords.expanded : theme.coords.single}
        <div
          class="cell {mark?.cls ?? ''}"
          class:dark={cellParityAt(col, row, s2, s3, axisOrder, flipRev)}
          class:light={!cellParityAt(col, row, s2, s3, axisOrder, flipRev)}
          class:last-move-origin={lastMove?.origin === key}
          class:last-move-dest={lastMove?.dest === key}
          class:sel={selected === key}
          class:move={!duckPlacement && legalTargets.get(key) === "move"}
          class:cap={!duckPlacement && legalTargets.get(key) === "cap"}
          class:duck-target={duckPlacement && pendingAction?.duckTo !== key && duckPlacement.board.canPlaceDuck(duckPlacement.move, pos)}
          class:dest={destKey === key}
          class:in-check={checkCells.has(key)}
          class:basic-promotion-preview={basicPre && openPlayerCard !== null && basicPromotionId !== "" && pos[Number(promoAxis)] === Number(promoValue)}
          style={mark?.style ?? ""}
          role="button"
          aria-disabled={basicPre ? true : undefined}
          tabindex={basicPre ? -1 : 0}
          aria-label={cellAccessibility(cellCoordsLabel(col, row, s2, s3), piece, game)}
          on:click={() => inExpanded ? onExpandedCell(col, row, s2, s3) : onCellClick(pos)}
          on:keydown={(e) => onCellKeydown(e, pos)}
        >
          {#if coordsVisible || (basicPre && openPlayerCard !== null)}
            <span class="cell-coord {coords.align}" class:has-bg={coords.bg !== null} aria-hidden="true">{cellCoordsLabel(col, row, s2, s3)}</span>
          {/if}
          {#if piece?.kind === "wall"}
            <span class="wall-fill" aria-hidden="true"></span>
          {:else if piece}
            {#if pieceFile(piece.kind)}
              <span
                class="piece img"
                role="img"
                aria-label={pieceLabel(piece.kind)}
                style:color={cellPieceColor(game.id, piece, game.playerColors)}
                style:--piece-img={'url(' + pieceFile(piece.kind) + ')'}
                style:--piece-outline={pieceOutline(game.playerOutlineColors?.[piece.player])}
              ></span>
            {:else}
              <span class="variant-token" role="img" aria-label={pieceLabel(piece.kind)}
                style:--token-color={cellPieceColor(game.id, piece, game.playerColors)}>
                {pieceSymbol(piece.kind)}
              </span>
            {/if}
          {/if}
        </div>
      {/snippet}

      {#snippet boardStage()}
        <div class="board-controls">
          {#if theme.settings.quickReplay && game.status !== "pre" && !mobileGameShortcuts}
            {@render replayControls(true)}
          {/if}
        {#if game.duckChess || (selected && viewCells?.[selected]?.kind === "joker")}
          <div class="board-guide" aria-live="polite">
            {#if game.duckChess}<button class="secondary" on:click={() => pieceHelp.open(game?.d, "duck")}>🦆 Modo Pato</button>{/if}
            {#if selected && viewCells?.[selected]?.kind === "joker"}
              <span>{selectedJoker ? "Coringa copia " + pieceLabel(selectedJoker).toLowerCase() : "Coringa à espera de uma jogada adversária"}</span>
            {/if}
          </div>
        {/if}
          {#if !basicPre || game.d > 2}
          <div class="axis-swap" bind:this={axisSwapEl}>
            <button
              class="ctrl"
              on:click={onAxisPanelToggle}
              aria-expanded={axisPanelOpen}
              aria-label="Girar e trocar eixos"
              title="Girar / trocar / inverter eixos (visual, só este navegador — salvo por jogo)"
            >
              ⇄
            </button>
            {#if axisPanelOpen}
              <!-- stopPropagation: sem ele, um flush síncrono dentro do clique
                   (ex.: "Restaurar padrão", que remove o próprio botão) desliga o
                   alvo do DOM antes do evento chegar ao document → o handler de
                   "clique fora" fecha o painel por engano. -->
              <div class="axis-swap-pop" on:click|stopPropagation>
                <span class="axis-swap-hint">
                  {#if swapSel === null}
                    Clique em dois eixos para trocá-los · ⇋ inverte a direção (girar)
                  {:else}
                    Agora: {AXIS_LABELS[swapSel]} → clique no segundo eixo
                  {/if}
                </span>
                <div class="axis-swap-axes">
                  {#each axisOrder as a (a)}
                    <div class="axis-chip {axisFlip[a] ? 'flipped' : ''}">
                      <button
                        type="button"
                        class="chip-swap {swapSel === a ? 'sel' : ''}"
                        on:click={() => pickSwapAxis(a)}
                        aria-pressed={swapSel === a}
                        title="Eixo {AXIS_LABELS[a]}"
                      >
                        <span class="chip-letter">{AXIS_LABELS[a]}</span>
                      </button>
                      <button
                        type="button"
                        class="chip-flip {axisFlip[a] ? 'on' : ''}"
                        on:click={() => toggleAxisFlip(a)}
                        aria-pressed={axisFlip[a]}
                        title="Inverter a direção do eixo {AXIS_LABELS[a]} (girar/espelhar o tabuleiro)"
                      >
                        ⇋
                      </button>
                    </div>
                  {/each}
                </div>
                {#if game.d === 2}
                  <button
                    type="button"
                    class="axis-swap-rotate"
                    on:click={rotate90}
                    title="Girar o tabuleiro 90° no sentido horário"
                  >
                    ⟳ Girar 90°
                  </button>
                {/if}
                {#if !isDefaultAxes}
                  <button type="button" class="axis-swap-reset" on:click={resetAxes}>
                    Restaurar padrão
                  </button>
                {/if}
              </div>
            {/if}
          </div>
          <button
            class="ctrl {coordsVisible ? 'on' : ''}"
            on:click={toggleCoordsQuick}
            aria-pressed={coordsVisible}
            aria-label="Mostrar/ocultar coordenadas"
            title={coordsVisible
              ? "Ocultar coordenadas (temporário — o padrão fica em ⚙ Configurações → Tabuleiro)"
              : "Mostrar coordenadas (temporário — o padrão fica em ⚙ Configurações → Tabuleiro)"}
          >
            #
          </button>
          <button
            class="ctrl {panLocked ? 'on' : ''}"
            on:click={togglePanLock}
            aria-pressed={panLocked}
            aria-label={panLocked ? "Liberar arrasto do tabuleiro" : "Bloquear arrasto do tabuleiro"}
            title={panLocked
              ? "Arrastar bloqueado — clique para liberar (a página rola)"
              : "Arrastar livre — clique para bloquear (a página rola)"}
          >
            {panLocked ? "🔒" : "🔓"}
          </button>
          <button class="ctrl" on:click={() => zoomBy(1.15)} aria-label="Aumentar zoom" title="Aumentar zoom">+</button>
          <button class="ctrl" on:click={() => zoomBy(1 / 1.15)} aria-label="Diminuir zoom" title="Diminuir zoom">−</button>
          {/if}
          <button class="ctrl" on:click={fitZoom} aria-label="Ajustar zoom" title="Ajustar tabuleiro à tela">↺</button>
          {#if hasA2}
            <button
              class="ctrl {expanded ? 'expanded' : ''}"
              on:click={toggleExpanded}
              aria-pressed={expanded}
              aria-label={expanded ? "Voltar ao modo de um tabuleiro" : "Expandir o tabuleiro para exibir o completo"}
              title={expanded ? "Voltar ao modo de um tabuleiro" : "Expandir o tabuleiro para exibir o completo"}
            >
              {expanded ? "⊟" : "⊞"}
            </button>
          {/if}
          <span class="promo-switch-wrap">
            <span class="promo-switch-label">Promoções</span>
            <button
              class="promo-switch {showPromotions ? 'on' : ''}"
              role="switch"
              aria-checked={showPromotions}
              on:click={toggleShowPromotions}
              aria-label="Exibir os planos de promoção"
              title="Exibir as casas que satisfazem o plano de promoção de cada jogador (na cor da peça do jogador)"
            >
              <span class="promo-switch-knob"></span>
            </button>
          </span>
        </div>
        {#if simMode}
          <div class="sim-banner" role="status">
            🔍 Simulação — nada do jogo real muda (qualquer jogador, qualquer peça)
          </div>
        {/if}
        <div class="board-row" bind:this={boardRowEl} use:watchBoardLayout>
          {#if hasA2 && !expanded && yBarSide === "left"}
            <AxisBar
              orientation={layoutMode === "portrait" ? "horizontal" : "vertical"}
              label={AXIS_LABELS[a2]}
              min={0}
              max={game.sizes[a2] - 1}
              value={sliceA2 ?? 0}
              onChange={(v) => onHiddenSliceChange(a2, v)}
            />
          {/if}
          {#if hasA3 && !expanded && yBarSide === "right"}
            <AxisBar
              orientation={layoutMode === "portrait" ? "horizontal" : "vertical"}
              label={AXIS_LABELS[a3]}
              min={0}
              max={game.sizes[a3] - 1}
              value={sliceA3 ?? 0}
              onChange={(v) => onHiddenSliceChange(a3, v)}
            />
          {/if}
          <div class="board-center">
            <div class="board-frame {expanded ? 'expanded' : ''} {simMode ? 'sim' : ''}" bind:this={boardFrameEl}>
              <div
                class="board-viewport"
                role="application"
                tabindex="0"
                aria-label="Tabuleiro"
                bind:this={viewportEl}
                on:pointerdown={onBoardDown}
                on:wheel={onBoardWheel}
                style="touch-action: {panEnabledNow ? 'none' : 'pan-y'}"
              >
                <div
                  class="board-transform"
                  bind:this={boardContentEl}
                  style="transform: translate({panX}px, {panY}px) scale({zoom})"
                >
              {#if expanded}
                {#if hasA3}
                  <div class="boards-outer" style="grid-template-columns: repeat({game.sizes[a3]}, 1fr)">
                    {#each range(game.sizes[a3]) as s3}
                      <div class="boards-col">
                        {#each range(game.sizes[a2]) as s2}
                          <div class="board-slot">
                            <span class="board-tag">{AXIS_LABELS[a2]}{s2} {AXIS_LABELS[a3]}{s3}</span>
                            <div class="grid" style="grid-template-columns: repeat({game.sizes[a0]}, 1fr)">
                              {#each range(game.sizes[a1]) as row}
                                {#each range(game.sizes[a0]) as col}
                                  {@render boardCell(col, row, s2, s3, true)}
                                {/each}
                              {/each}
                            </div>
                          </div>
                        {/each}
                      </div>
                    {/each}
                  </div>
                {:else if hasA2}
                  <div class="boards-outer">
                    {#each range(game.sizes[a2]) as s2}
                      <div class="board-slot">
                        <span class="board-tag">{AXIS_LABELS[a2]}{s2}</span>
                        <div class="grid" style="grid-template-columns: repeat({game.sizes[a0]}, 1fr)">
                          {#each range(game.sizes[a1]) as row}
                            {#each range(game.sizes[a0]) as col}
                              {@render boardCell(col, row, s2, null, true)}
                            {/each}
                          {/each}
                        </div>
                      </div>
                    {/each}
                  </div>
                {/if}
              {:else}
                <div class="grid" style="grid-template-columns: repeat({game.sizes[a0]}, 1fr)">
                {#each range(game.sizes[a1]) as row}
                  {#each range(game.sizes[a0]) as col}
                    {@render boardCell(col, row, sliceA2, sliceA3, false)}
                  {/each}
                {/each}
              </div>
              {/if}
                </div>
              </div>
            </div>
          </div>
          {#if hasA2 && !expanded && yBarSide === "right"}
            <AxisBar
              orientation={layoutMode === "portrait" ? "horizontal" : "vertical"}
              label={AXIS_LABELS[a2]}
              min={0}
              max={game.sizes[a2] - 1}
              value={sliceA2 ?? 0}
              onChange={(v) => onHiddenSliceChange(a2, v)}
            />
          {/if}
          {#if hasA3 && !expanded && yBarSide === "left"}
            <AxisBar
              orientation={layoutMode === "portrait" ? "horizontal" : "vertical"}
              label={AXIS_LABELS[a3]}
              min={0}
              max={game.sizes[a3] - 1}
              value={sliceA3 ?? 0}
              onChange={(v) => onHiddenSliceChange(a3, v)}
            />
          {/if}
        </div>
        {#if (game.status === "active" || simMode) && (theme.settings.confirmRequired || pendingAction || replayStep > 0)}
          <div class="confirm-bar" bind:this={confirmBarEl}>
            {#if pendingAction}
              <div class="confirm-desc">
                Mover {keyDisplayLabel(pendingAction.from, axisOrder, flipRev)} → {keyDisplayLabel(pendingAction.to, axisOrder, flipRev)}
              </div>
              {#if pendingPromo}
                <div class="promo-pick">
                  <span class="slot-label">Promover peão para</span>
                  <div class="promo-pick-btns">
                    {#each pendingPromo.options as k (k)}
                      <button
                        class="promo-pick-btn"
                        class:on={!promoteOnChoice && promoChoice === k}
                        title={pieceLabel(k)}
                        aria-label={pieceLabel(k)}
                        aria-pressed={promoteOnChoice ? undefined : promoChoice === k}
                        disabled={loading}
                        on:click={() => choosePromotion(k)}
                      >
                        {#if pieceFile(k)}
                          <span
                            class="piece img"
                            role="img"
                            aria-hidden="true"
                            style="color: {playerColor(game.id, pendingPromo.player, game.playerColors)}; --piece-img: url({pieceFile(k)}); --piece-outline: {pieceOutline(game.playerOutlineColors?.[pendingPromo.player])}"
                          ></span>
                        {:else}
                          {pieceLabel(k)}
                        {/if}
                      </button>
                    {/each}
                  </div>
                </div>
              {/if}
              {#if duckPlacement}
                <span class="duck-instruction" role="status">
                  {pendingAction.duckTo ? "Pato em " + keyDisplayLabel(pendingAction.duckTo, axisOrder, flipRev) : "Escolha uma casa vazia para o pato."}
                </span>
              {/if}
              <div class="confirm-btns">
                {#if !promoteOnChoice}
                  <button class="confirm" on:click={confirmPendingAction} disabled={loading || (duckPlacement !== null && !pendingAction.duckTo)}>
                    Confirmar
                  </button>
                {/if}
                <button class="secondary" on:click={cancelPendingAction}>
                  Cancelar
                </button>
              </div>
            {:else}
              {#if replayStep > 0}
                <button class="secondary" on:click={() => setReplayStep(0)}>Voltar ao vivo</button>
              {:else}
                <span class="hint">Marque a peça e o destino; confirme a jogada.</span>
              {/if}
            {/if}
          </div>
        {/if}
      {/snippet}

      {#snippet replayControls(compact: boolean)}
        {#if !simMode && replayMoves.length > 0}
          <div class="replay-ctrl" class:compact-replay={compact} role="group" aria-label="Replay do histórico">
            <button type="button" class="replay-btn" on:click={() => setReplayStep(replayStep + 1)}
              disabled={replayStep >= replayMoves.length || loading} aria-label="Voltar uma jogada no histórico (replay)">←</button>
            {#if replayStep > 0}
              <button type="button" class="replay-live" on:click={() => setReplayStep(0)} aria-label="Voltar ao tabuleiro ao vivo">
                <span aria-live="polite">{replayShown}/{replayMoves.length}</span>
                <span>Ao vivo</span>
              </button>
            {:else}
              <span class="replay-pos">Ao vivo</span>
            {/if}
            <button type="button" class="replay-btn" on:click={() => setReplayStep(replayStep - 1)}
              disabled={replayStep === 0 || loading} aria-label="Avançar uma jogada no histórico">→</button>
          </div>
        {/if}
      {/snippet}

      {#snippet historyPanel()}
        {#if (game.status === "active" || game.status === "finished") && viewHistory.length > 0}
          <div class="history-panel">
            <div class="history-head">
              <button class="history-toggle" on:click={() => (historyOpen = !historyOpen)} aria-expanded={historyOpen}>
                📜 Histórico ({viewHistory.length}) {historyOpen ? "▾" : "▸"}{#if simMode} · 🔍{/if}
              </button>
              {#if !wideGamePanel || !theme.settings.quickReplay}
                {@render replayControls(false)}
              {/if}
            </div>
            {#if historyOpen}
              <div class="history-list">
                {#each [...viewHistory].reverse() as e, i (viewHistory.length - i)}
                  {#if e.type === "move" && !simMode}
                    <button class="history-line history-link" aria-current={e.n === replayShown ? "step" : undefined}
                      disabled={loading} on:click={() => openReplayMove(e)}>
                      {historyLine(game, e, axisOrder, flipRev)}
                    </button>
                  {:else}
                    <div class="history-line {e.type === 'move' ? '' : 'history-end'}">
                      {historyLine(game, e, axisOrder, flipRev)}
                      {#if simMode && viewHistory.length - i - 1 >= simBaseHistoryLength}
                        <span class="sim-tag" title="Jogada simulada">🔍 sim</span>
                      {/if}
                    </div>
                  {/if}
                {/each}
              </div>
            {:else}
              <div class="history-line history-last">
                {#if viewHistory.length > 0}
                  {historyLine(game, viewHistory[viewHistory.length - 1]!, axisOrder, flipRev)}
                  {#if simMode && viewHistory.length - 0 > simBaseHistoryLength}
                    <span class="sim-tag" title="Jogada simulada">🔍 sim</span>
                  {/if}
                {/if}
              </div>
            {/if}
          </div>
        {/if}
      {/snippet}

      {#snippet chatPanel()}
        {#if user}
          <div class="chat-panel">
            <button
              class="chat-toggle"
              on:click={() => (chatOpen = !chatOpen)}
              aria-expanded={chatOpen}
            >
              💬 Chat ({chatMessages.length}) {chatOpen ? "▾" : "▸"}
            </button>
            {#if chatOpen}
              <div class="chat-tools">
                <label class="chat-hide-spec">
                  <input
                    type="checkbox"
                    checked={chatHideSpec}
                    on:change={(e) => setChatHideSpec((e.currentTarget as HTMLInputElement).checked)}
                  />
                  Esconder mensagens de expectadores
                </label>
                {#if chatBans.length > 0}
                  <span class="chat-bans">
                    ⛔ banidos: {chatBans.length}
                  </span>
                {/if}
              </div>
              <div class="chat-list" bind:this={chatListEl}>
                {#each chatItems as item (item.m.id)}
                  <div class="chat-line {item.isPlayer ? 'chat-player' : 'chat-spectator'}">
                    <span class="chat-name" style={item.nameStyle}>{item.m.name}</span>
                    <span class="chat-time">{chatTime(item.m.at)}</span>
                    <span class="chat-text">{item.m.text}</span>
                    {#if isPlayerGame() && !item.isPlayer}
                      {#if chatBannedSet.has(item.m.userId)}
                        <button
                          class="chat-unban"
                          on:click={() => unbanChatUser(item.m.userId, item.m.name)}
                          title="Remover o banimento deste expectador"
                        >
                          ⛔ Desbanir
                        </button>
                      {:else}
                        <button
                          class="chat-ban"
                          on:click={() => banChatUser(item.m.userId, item.m.name)}
                          title="Banir este expectador do chat"
                        >
                          ⛔ Banir
                        </button>
                      {/if}
                    {/if}
                  </div>
                {:else}
                  <div class="chat-empty">Sem mensagens ainda.</div>
                {/each}
              </div>
              {#if chatBannedMe}
                <div class="chat-banned-note">
                  Você está banido do chat deste jogo — qualquer jogador pode desbanir você.
                </div>
              {:else}
                <form class="chat-form" on:submit|preventDefault={sendChat}>
                  <input
                    bind:value={chatText}
                    placeholder="Escreva uma mensagem…"
                    maxlength="500"
                    aria-label="Mensagem do chat"
                  />
                  <button type="submit" disabled={chatSending || chatText.trim() === ""}>
                    Enviar
                  </button>
                </form>
              {/if}
            {/if}
          </div>
        {/if}
      {/snippet}

      {#snippet playerAppearance(gameId: string)}
        <PlayerColors
          {gameId}
          slots={colorSlots}
          draft={colorEdits}
          outlines={outlineEdits}
          {loading}
          anyDirty={colorChanges.length > 0}
          onChange={(slot, value) => editAppearance(slot, "color", value)}
          onOutline={(slot, value) => editAppearance(slot, "outline", value)}
          onSave={savePlayerColors}
        />
      {/snippet}

      {#snippet gamePanelTabs()}
        <nav class="game-panel-tabs" aria-label="Painel da partida">
          {#each gamePanels as panel (panel.id)}
            {#if panel.id !== "chat" || user}
              <button class="secondary" aria-pressed={panelView === panel.id} on:click={() => (panelView = panel.id)}>
                {panel.label}
              </button>
            {/if}
          {/each}
        </nav>
      {/snippet}

      <div class="game-shell" data-status={game.status} data-mode={layoutMode}
        class:with-game-dock={game.status !== "pre" && wideGamePanel && dockVisible}
        class:mobile-game-tools={game.status !== "pre" && mobileGameShortcuts}>
        <!-- ============ PRE: tudo inline, rola a página ============ -->
        {#if game.status === "pre"}
          {@const invitation = myInvitations.find((item) => item.gameId === game?.id)}
          {#if invitation}
            <div class="actions">
              <button on:click={() => acceptInvitation(invitation)} disabled={loading}>Aceitar convite de {invitation.creatorName}</button>
            </div>
          {/if}
          <header class="pre-head">
            <div class="game-title">
              {#if editingGameId === game.id}
                <div class="gi-name-edit">
                  <input
                    class="gi-name-input"
                    type="text"
                    autocomplete="off"
                    disabled={renameLoading}
                    bind:value={newName}
                    on:keydown={onRenameKeydown}
                  />
                  <button
                    class="gi-edit-btn gi-save"
                    aria-label="Salvar nome"
                    disabled={renameLoading}
                    on:click={() => saveRename()}
                  >
                    ✓
                  </button>
                  <button
                    class="gi-edit-btn gi-cancel"
                    aria-label="Cancelar"
                    on:click={cancelRename}
                  >
                    ✕
                  </button>
                </div>
              {:else}
                {game.name} — {statusLabel(game.status)}
                {#if canManageGame}
                  <button
                    class="gi-pencil"
                    aria-label="Renomear jogo"
                    on:click={() => startRename(game)}
                  >
                    ✏️
                  </button>
                {/if}
              {/if}
            </div>
            {#if game.championshipId}
              <button class="tiny secondary" on:click={returnToChampionship}>Voltar ao campeonato</button>
            {/if}
            {#if game.status === "pre"}{@render setupModePicker()}{/if}
          </header>
          <div class="stage pre-stage">
            {@render boardStage()}
          </div>
          <div class="pre-panels">
          {#if game.scheduledAt}
            <div class="setup">
              <h3>{championships.find(c => c.id === game?.championshipId)?.name ?? "Campeonato"}</h3>
              <p>Início agendado para {scheduleLabel(game.scheduledAt)}.</p>
              {#if game.entryDeadline}<p class="hint">Prazo para entrar até {scheduleLabel(game.entryDeadline)}.</p>{/if}
              {#if game.scheduleBlocker}
                <p class="hint">{game.scheduleBlocker} Após o horário, a partida começa assim que estiver pronta e os jogadores estiverem livres.</p>
              {/if}
              {#if canAdministerGame && !game.cancelledChampionship && game.status === "pre"}
                <form class="match-schedule" on:submit|preventDefault={saveSchedule}>
                  <label for="reschedule">Reagendar (horário local)</label>
                  <input id="reschedule" type="datetime-local" bind:value={scheduleEdit} required />
                  <button disabled={loading || !scheduleEdit || scheduleEdit === localDateInput(game.scheduledAt)}>Salvar horário</button>
                </form>
              {/if}
            </div>
          {/if}
          {#if canManageGame && !game.championshipId}
            <div class="setup">
              <ReserveBotForm config={game.reserveBot} busy={loading} {stockfishAvailable} save={config => saveReserveBot(config)} />
            </div>
          {:else if game.reserveBot}
            <p class="hint">Bot reserva {game.championshipId ? "do campeonato" : "da partida"} · {BOT_LEVELS[game.reserveBot.level].label}</p>
          {/if}
          {#if basicPre}
            <div class="setup basic-ready">
              <div>
                {#if game.players.some((p) => !p.registered)}
                  {game.championshipModel ? "Configure as regras e o tabuleiro. As vagas serão preenchidas nas partidas geradas." : game.generatedMatch ? "Aguardando os jogadores da tabela." : "Preencha as vagas para começar."}
                {:else if game.promotions.some((p) => p === null)}
                  Defina onde os peões promovem para começar.
                {:else}
                  {game.scheduledAt ? "Tudo pronto para o horário agendado." : "Tudo pronto para começar."}
                {/if}
              </div>
              {#if canManageGame && !game.scheduledAt && !game.championshipModel}
                <button on:click={startGame} disabled={loading || !canStartGame}>Iniciar jogo</button>
              {/if}
              {#if message}<div class="message" role="status">{message}</div>{/if}
              {#if error}<div class="message error" role="alert">{error}</div>{/if}
            </div>
          {:else if game.status === "pre"}
          <div class="actions">
            <span
              class="hint {
                game.players.some((p) => !p.registered) ||
                game.promotions.some((p) => p === null)
                  ? 'blocking'
                  : ''
              }"
            >
              {#if game.championshipModel}
                As partidas geradas usarão estas regras e este tabuleiro.
              {:else if game.generatedMatch}
                As vagas são definidas pela tabela do campeonato.
              {:else if userRole(game) === "expectador"}
                Inscreva-se num slot abaixo para poder jogar; depois o criador inicia.
              {:else}
                {#if game.players.some((p) => !p.registered)}
                  {#if userRole(game) === "criador" && userSlot(game) === null}
                    Todos os slots precisam de um jogador — o criador também se inscreve (clique em “Inscrever” num slot);
                  {:else}
                    Todos os slots precisam de um jogador;
                  {/if}
                {/if}
                {#if game.promotions.some((p) => p === null)}
                  todos os planos de promoção precisam estar definidos.
                {/if}
                {#if !game.players.some((p) => !p.registered) &&
                  !game.promotions.some((p) => p === null)}
                  O jogo está pronto.
                {/if}
              {/if}
            </span>
          </div>
        {/if}
                    {#if game.status === "pre"}
          <div class="setup players-panel">
            <div class="row">
              <h3>{basicPre ? "Jogadores" : "Jogadores · ordem de turnos"}</h3>
              {#if !basicPre}
              <span class="row-actions">
                <button class="help-btn" title="Regras de jogadores e inscrição" on:click={() => { helpJogadores = !helpJogadores; }}>?</button>
                <button class="help-btn" title="Regras de turnos" on:click={() => { helpTurno = !helpTurno; }}>?</button>
                {#if canManageGame}
                  <button class="help-btn" title="Regras de promoção" on:click={() => { helpPromocao = !helpPromocao; }}>?</button>
                {/if}
              </span>
              {/if}
            </div>

            {#if !basicPre && helpJogadores}
              <div class="help-text">
                Cada jogo tem de 2 a 24 slots, definidos pelo criador ao criar o
                jogo. Quem tem conta clica em "Inscrever" num slot vazio (o
                criador também pode se inscrever). Se você JÁ está inscrito e
                clica em "Inscrever" em outro slot, deduzimos que outra pessoa
                vai jogar no MESMO aparelho: é só dar um nome ao co-jogador
                (convidado, sem conta). Cada aparelho pode inscrever vários
                convidados, um por slot vazio — quando for a vez deles, quem está
                logado faz a jogada na tela. A ordem da lista é a ordem de
                turnos: o criador pode subir/baixar jogadores na lista ou
                aleatorizar. O jogo só pode começar quando todos os slots estão
                preenchidos.
              </div>
            {/if}
            {#if !basicPre && helpTurno}
              <div class="help-text">
                A lista mostra a ordem de turnos (1º, 2º, ...). Depois que o jogo
                começa, o turno avança nessa ordem e volta ao primeiro.
              </div>
            {/if}
            {#if !basicPre && helpPromocao}
              <div class="help-text">
                O criador define o plano de promoção de cada jogador (eixo =
                valor, ex.: Z = 1): uma linha em 2D, um plano em 3D e um
                hiperplano em 4D. O peão promove ao chegar ao plano. O peão
                nunca começa sobre o plano nem se move afastado dele.
              </div>
            {/if}

            {#if !basicPre && game.numPlayers > 2 && (canManageGame || game.teams)}
              <div class="help-text">
                {#if canManageGame}
                  Escolha o mesmo time nas vagas que vão jogar juntas. Mantenha pelo menos dois times.
                  {#if game.teams}
                    <button class="tiny" disabled={loading} on:click={() => saveTeams(range(game.numPlayers))}>Voltar ao modo individual</button>
                  {/if}
                {/if}
                {#if game.teams}
                  Aliados não se capturam nem dão xeque entre si. Cada um move suas peças e defende seu rei.
                  {game.rules.victory === "score" ? "Os pontos dos integrantes se somam, mesmo após a eliminação." : "Vence o último time com rei."}
                {/if}
              </div>
            {/if}
            <div class="slot-list">
              {#each game.turnOrder as pid, pos (pid)}
                <div class="player-card {openPlayerCard === pid ? 'open' : ''}">
                  <div class="pc-head">
                    {#if !basicPre && canManageGame}
                      <button
                        class="slot-arrow"
                        title="Subir na ordem"
                        disabled={pos === 0 || loading}
                        on:click={() => moveSlot(pos, -1)}
                      >
                        ↑
                      </button>
                      <button
                        class="slot-arrow"
                        title="Baixar na ordem"
                        disabled={pos >= game.turnOrder.length - 1 || loading}
                        on:click={() => moveSlot(pos, 1)}
                      >
                        ↓
                      </button>
                    {/if}
                    <span class="slot-swatch" style="background:{playerColor(game.id, pid, colorEdits)}"></span>
                    <span class="slot-name">{basicPre && !game.players[pid]?.registered ? `Vaga ${pid + 1}` : playerNameFor(game, pid)}</span>
                    {#if !basicPre}<span class="slot-turno">#{pos + 1}</span>{/if}
                    {#if !basicPre && game.numPlayers > 2 && canManageGame}
                      <select aria-label={"Time da vaga " + (pid + 1)} disabled={loading}
                        value={game.teams?.[pid] ?? pid} on:change={(e) => changeTeam(pid, e.currentTarget)}>
                        {#each range(game.numPlayers) as team}
                          <option value={team}>Time {team + 1}</option>
                        {/each}
                      </select>
                    {/if}
                    {#if !basicPre}
                    <span class="slot-promo {game.promotions[pid] === null ? 'unset' : ''}">
                      {#if game.promotions[pid]}
                        {AXIS_LABELS[game.promotions[pid].axis]} = {game.promotions[pid].value}
                      {:else}
                        —
                      {/if}
                    </span>
                    {/if}
                    <div class="slot-btns">
                      {#if game.players.find((p) => p.id === pid && p.userId === user?.id && !p.guest)}
                        <button
                          class="tiny danger"
                          title="Sair deste slot"
                          disabled={loading}
                          on:click={unregisterSelf}
                        >
                          Sair
                        </button>
                      {:else if guestSlot === pid}
                        <div class="guest-form">
                          <input
                            class="guest-input"
                            type="text"
                            aria-label={guestBotLevel ? "Nome do bot" : "Nome do co-jogador"}
                            placeholder={guestBotLevel ? "Nome do bot (opcional)" : "Nome do co-jogador"}
                            maxlength="50"
                            value={guestName}
                            on:input={(e) => { guestName = (e.target as HTMLInputElement).value; }}
                            on:keydown={(e) => { if (e.key === "Enter") void addGuest(pid); }}
                          />
                          {#if guestBotLevel}
                            <label>Bot
                              <select aria-label="Bot" value={guestBotLevel} on:change={(e) => {
                                guestBotLevel = e.currentTarget.value as BotLevel;
                                guestBotSeconds = defaultBotMs(guestBotLevel) / 1000;
                                guestBotNodes = null;
                                guestBotStyle = "equilibrado";
                              }}>
                                {#each Object.entries(BOT_LEVELS) as [key, profile]}
                                  {#if key !== "stockfish" || stockfishAvailable || guestBotLevel === "stockfish"}
                                    <option value={key} disabled={key === "stockfish" && !stockfishAvailable}>{profile.label}</option>
                                  {/if}
                                {/each}
                              </select>
                            </label>
                            {#if !basicPre}
                              <BotSettings level={guestBotLevel} {stylesEnabled} bind:style={guestBotStyle} bind:seconds={guestBotSeconds} bind:nodeLimit={guestBotNodes} />
                            {/if}
                          {/if}
                          <button class="tiny" title={guestBotLevel ? "Confirmar bot" : "Confirmar co-jogador"}
                            disabled={loading || (guestBotLevel === "stockfish" && !stockfishAvailable)} on:click={() => addGuest(pid)}>
                            ✓
                          </button>
                          <button class="tiny" title="Cancelar" on:click={() => { guestSlot = null; guestName = ""; }}>
                            ✕
                          </button>
                          {#if guestBotLevel && classicSetup && !stockfishAvailable}
                            {#if !stockfishRuntime}
                              <small class="hint">Para usar o Stockfish, abra no navegador ou atualize o APK para a versão 1.9.0 ou mais recente.</small>
                            {:else if canManageGame && !game.generatedMatch}
                              <button type="button" class="tiny secondary" disabled={loading} on:click={enableClassicPromotions}>
                                Usar promoções clássicas para Stockfish
                              </button>
                            {:else}
                              <small class="hint">O Stockfish precisa de promoções clássicas para os dois jogadores.</small>
                            {/if}
                          {/if}
                          {#if guestBotLevel && basicPre}<BotRatings level={guestBotLevel} />{/if}
                        </div>
                      {:else if game.players[pid]?.reserveCalled}
                        <span class="slot-occupied">🤖 Bot reserva</span>
                      {:else if game.players.find((p) => p.id === pid && p.guest)}
                        {@const level = game.players[pid]?.botLevel}
                        <span class="slot-occupied">
                          {level ? "🤖 Bot" : "👤 convidado"}
                        </span>
                        {#if game.players[pid]?.userId === user?.id || (game.championshipId && canManageGame)}
                          <button class="tiny danger" title={level ? "Remover bot" : "Remover convidado"} disabled={loading} on:click={() => removeGuest(pid)}>
                            Remover
                          </button>
                        {/if}
                      {:else if game.players.find((p) => p.id === pid && p.registered)}
                        {#if !basicPre}<span class="slot-occupied">ocupado</span>{/if}
                        {#if game.championshipId && canManageGame && game.players[pid]?.userId !== user?.id}
                          <button class="tiny danger" disabled={loading} on:click={() => removeGuest(pid)}>Liberar vaga</button>
                        {/if}
                      {:else if game.championshipModel}
                        <span class="slot-occupied">Posição do modelo</span>
                      {:else if game.players[pid]?.reserved}
                        <span class="slot-occupied">Convite pendente</span>
                      {:else if game.championshipId && !canManageGame}
                        <span class="slot-occupied">Vaga por convite</span>
                      {:else}
                        <button
                          class="tiny"
                          title={userSlot(game) !== null ? "Inscrição de co-jogador deste aparelho (sem conta)" : "Inscrição"}
                          disabled={loading}
                          on:click={() => onRegisterClick(pid)}
                        >
                          {basicPre ? (userSlot(game) === null ? "Jogar nesta vaga" : "Adicionar no aparelho") : "Inscrever"}
                        </button>
                        {#if user && isPlayerGame()}
                          <button class="tiny" disabled={loading} on:click={() => openGuestSlot(pid, stockfishAvailable ? "stockfish" : "estrategista")}>Adicionar bot</button>
                        {/if}
                      {/if}
                      {#if canAdministerGame && game.players[pid]?.canCallReserve && !game.cancelledChampionship}
                        <button class="tiny secondary" disabled={loading}
                          on:click={() => game && callReserve(game.id, pid, !!game.players[pid]?.reserved)}>
                          Chamar reserva para a vaga {pid + 1}
                        </button>
                      {:else if canAdministerGame && game.players[pid]?.canCancelForReserve && !game.cancelledChampionship}
                        <button class="tiny danger" disabled={loading}
                          on:click={() => game && cancelReserveMatch(game.id, pid)}>Cancelar partida</button>
                      {/if}
                    </div>
                    {#if canManageGame && !basicPre}
                      <button
                        class="pc-toggle"
                        title="Configurar jogador (promoção)"
                        aria-expanded={openPlayerCard === pid}
                        on:click={() => togglePlayerCard(pid)}
                      >
                        {openPlayerCard === pid ? "▾" : "▸"}
                      </button>
                    {/if}
                  </div>

                  {#if !basicPre && game.players[pid]?.botLevel && game.players[pid]?.userId === user?.id}
                    <BotTimeForm {stylesEnabled} botStyle={game.players[pid].botStyle ?? "equilibrado"} level={game.players[pid].botLevel} name={game.players[pid].name}
                      thinkMs={game.players[pid].botThinkMs ?? defaultBotMs(game.players[pid].botLevel)}
                      maxNodes={game.players[pid].botNodeLimit ?? null}
                      save={(ms, nodes, style) => saveBotSettings(pid, ms, nodes, style)} />
                  {/if}
                  {#if basicPre}
                    {@const plane = game.promotions[pid]}
                    <div class="basic-promotion">
                      <span>{plane ? `Peões promovem em ${promotionLineLabel(plane, axisOrder, flipRev).toLowerCase()}` : "Promoção a definir"}</span>
                      {#if canManageGame}
                        <button class="tiny secondary" aria-expanded={openPlayerCard === pid} on:click={() => togglePlayerCard(pid)}>
                          {openPlayerCard === pid ? "Fechar" : plane ? "Alterar promoção" : "Definir promoção"}
                        </button>
                      {/if}
                    </div>
                    {#if canManageGame && openPlayerCard === pid}
                      <form class="basic-promotion-form" on:submit|preventDefault={() => savePromotion(true)}>
                        <label for="promotion-destination">Onde os peões se tornam outra peça?</label>
                        <select id="promotion-destination" value={basicPromotionId} on:change={(e) => {
                          basicPromotionId = e.currentTarget.value;
                          if (basicPromotionId) [promoAxis, promoValue] = basicPromotionId.split(":");
                        }}>
                          <option value="">Escolha o destino</option>
                          {#each basicPromotionChoices as choice (choice.id)}
                            <option value={choice.id} disabled={choice.disabled}>{choice.label}</option>
                          {/each}
                        </select>
                        <button type="submit" disabled={loading || !basicPromotionId}>Salvar promoção</button>
                      </form>
                    {/if}
                  {:else if canManageGame && openPlayerCard === pid}
                    <div class="pc-body">
                      <div class="pc-section">
                        <h4>Plano de promoção</h4>
                        <div class="promo-row">
                          <span class="slot-label">Eixo</span>
                          <select
                            value={promoAxis}
                            on:change={(e) => { promoAxis = (e.target as HTMLSelectElement).value; }}
                          >
                            {#each range(game.d) as i}
                              <option value={String(i)}>{AXIS_LABELS[i]}</option>
                            {/each}
                          </select>
                          <span class="slot-label">Valor</span>
                          <input
                            value={promoValue}
                            on:input={(e) => { promoValue = (e.target as HTMLInputElement).value; }}
                          />
                          <button title="Salvar plano" on:click={() => savePromotion()} disabled={loading}>
                            ✓
                          </button>
                        </div>
                        <p class="hint">
                          Ex.: Z = 1 — linha em 2D, plano em 3D, hiperplano em
                          4D. O peão promove ao chegar lá e nunca se afasta dele.
                        </p>
                      </div>

                      <div class="pc-section">
                        <h4>Peças de promoção</h4>
                        <p class="hint">
                          Quais peças o peão pode se tornar ao chegar ao plano
                          (mínimo 1). As peças variantes e a amazona começam desmarcadas.
                        </p>
                        <label class="piece-search">
                          Buscar opções de promoção
                          <input type="search" bind:value={promotionSearch} placeholder="Nome da peça" />
                        </label>
                        <div class="promo-opts">
                          {#each promotionOptionsShown as k (k.kind)}
                            <label class="promo-opt">
                              <input
                                type="checkbox"
                                checked={promoOpts.has(k.kind)}
                                on:change={() => togglePromoOpt(k.kind)}
                              />
                              {#if pieceFile(k.kind)}
                                <span
                                  class="piece img promo-opt-piece"
                                  role="img"
                                  aria-hidden="true"
                                  style="color: {playerColor(game.id, pid, colorEdits)}; --piece-img: url({pieceFile(k.kind)}); --piece-outline: {pieceOutline(outlineEdits[pid])}"
                                ></span>
                              {/if}
                              {k.label}
                            </label>
                          {:else}
                            <p class="hint">Nenhuma peça corresponde à busca.</p>
                          {/each}
                        </div>
                        <div class="btns">
                          <button
                            on:click={savePromotionOptions}
                            disabled={loading || !promoOptionsDirty || promoOpts.size === 0}
                          >
                            Salvar peças de promoção
                          </button>
                        </div>
                      </div>

                    </div>
                  {/if}
                </div>
              {/each}
            </div>

            {#if !basicPre && canManageGame}
              <div class="btns">
                <button class="secondary" title="Aleatorizar a ordem de turnos" on:click={shuffleSlots} disabled={loading}>
                  🎲 Aleatorizar turnos
                </button>
              </div>
            {/if}
          </div>

          {#if !basicPre && isParticipant(game, user)}
            <div class="setup">
              {@render playerAppearance(game.id)}
            </div>
          {/if}

          {#if canManageGame}
            <div class="setup time-panel">
              <h3>Tempo</h3>
              <TimeControlPicker
                value={timeControlEdit}
                on:change={(e) => (timeControlEdit = e.detail)}
              />
              <div class="btns">
                <button on:click={saveTimeControl} disabled={loading || !timeDirty || !validTimeControl(timeControlEdit)}>
                  Salvar tempo
                </button>
              </div>
            </div>
          {/if}

          {#if !basicPre && canManageGame}
            <div class="setup time-panel">
              <h3>Regras</h3>
              {#if game.numPlayers >= 3}
                {#if game.duckChess}<p class="rpk-hint">{rulesSummary(game)}</p>{/if}
                <RulesPicker
                  duckChess={game.duckChess === true}
                  value={rulesEdit}
                  on:change={(e) => (rulesEdit = e.detail)}
                />
                <div class="btns">
                  <button on:click={saveRules} disabled={loading || !rulesDirty()}>
                    Salvar regras
                  </button>
                </div>
              {:else}
                <p class="rpk-hint">{rulesSummary(game)}</p>
              {/if}
            </div>
          {:else if !basicPre}
            <div class="players">
              Criador: {game.creator.name} · Jogadores:
              {#each game.players as p (p.id)}
                <span class="tag">
                  <span class="slot-swatch" style="background:{playerColor(game.id, p.id, game.playerColors)}"></span>
                  {p.botLevel ? "🤖 " : p.guest ? "👤 " : ""}{p.name}
                </span>
              {/each}
              <p class="rules-line">{rulesSummary(game)}</p>
            </div>
          {/if}

          {#if canManageGame && !game.championshipModel}
            <div class="setup invites-panel">
              <h3>{basicPre ? "Convidar alguém" : "📨 Convites"}</h3>
              {#if !basicPre}
              <p class="hint">
                A vaga fica reservada para a conta convidada até o aceite ou a revogação.
              </p>
              {/if}
              {#if emptySlots.length === 0}
                <p class="hint">Todas as vagas estão ocupadas ou reservadas.</p>
              {:else}
                <form class="invite-form" on:submit|preventDefault={inviteUser}>
                  <label for="invite-user">{basicPre ? "Quem vai jogar?" : "Usuário"}</label>
                  <select
                    id="invite-user"
                    value={inviteUserId}
                    on:change={(e) => { inviteUserId = (e.currentTarget as HTMLSelectElement).value; }}
                  >
                    <option value="">— escolher —</option>
                    {#each inviteCandidates as u (u.id)}
                      <option value={u.id}>{u.name}</option>
                    {/each}
                  </select>
                  {#if !basicPre || emptySlots.length > 1}
                  <label for="invite-slot">{basicPre ? "Vaga" : "Slot"}</label>
                  <select
                    id="invite-slot"
                    value={effectiveInviteSlot !== null ? String(effectiveInviteSlot) : ""}
                    on:change={(e) => { inviteSlot = Number((e.currentTarget as HTMLSelectElement).value); }}
                  >
                    {#each emptySlots as s (s)}
                      <option value={String(s)}>{basicPre ? `Vaga ${s + 1}` : `#${s + 1} · ${game.turnOrder.indexOf(s) + 1}º na ordem`}</option>
                    {/each}
                  </select>
                  {/if}
                  <button
                    type="submit"
                    disabled={loading || !inviteUserId || inviteCandidates.length === 0}
                  >
                    Convidar
                  </button>
                </form>
                {#if inviteCandidates.length === 0 && usersCache.length > 0}
                  <p class="hint">Nenhuma conta disponível para convidar.</p>
                {/if}
              {/if}
              {#if gameInvites.length > 0}
                <div class="invite-list">
                  {#each gameInvites as inv (inv.id)}
                    <div class="invite-row">
                      <span class="invite-row-name">👤 {inv.userName}</span>
                      <span class="invite-row-slot">Vaga {inv.slot + 1}</span>
                      {#if !basicPre}<span class="invite-row-time">{timeAgo(inv.invitedAt)}</span>{/if}
                      <button
                        class="tiny danger"
                        title="Revogar convite"
                        aria-label="Revogar convite"
                        disabled={loading}
                        on:click={() => revokeInvite(inv.userId, inv.userName)}
                      >
                        ✕
                      </button>
                    </div>
                  {/each}
                </div>
              {:else if !basicPre}
                <p class="hint">Nenhum convite pendente.</p>
              {/if}
            </div>
          {/if}
        {/if}
            {#if !basicPre}
            <div class="message-strip">
              {#if message}<div class="message">{message}</div>{/if}
              {#if error}<div class="message error">{error}</div>{/if}
            </div>
            {@render historyPanel()}
            {@render chatPanel()}
            {/if}
                    {#if advancedMode && canManageGame && game.status === "pre"}
          <div class="setup board-wrap">
            <h3>Configurar tabuleiro (criador)</h3>
            <p>
              Clique numa célula para colocar a peça; clique de novo numa célula
              com peça para removê-la. O tabuleiro é travado depois do início.
            </p>
            {#if theme.settings.pieceCatalog}
              <div class="piece-catalog-filters">
                <label class="piece-search">
                  <span>Buscar peça</span>
                  <input type="search" placeholder="Ex.: Nightrider" bind:value={pieceSearch} />
                </label>
                <div class="piece-search">
                  <label for="piece-family">Família de peças</label>
                  <select id="piece-family" bind:value={pieceFamily}>
                    <option value="all">Todas</option>
                    <option value="original">Peças originais</option>
                    {#each families as [id, label] (id)}
                      <option value={id}>{label}</option>
                    {/each}
                  </select>
                </div>
              </div>
            {/if}
            {#if chosenPiece}
              <div class="piece-help-row">
                {#if chosenPiece.description}
                  <p class="hint" aria-live="polite"><strong>{chosenPiece.label}.</strong> {chosenPiece.description}</p>
                {/if}
                <button class="secondary" on:click={() => pieceHelp.open(game?.d, chosenPiece?.kind)}>
                  Como esta peça se move?
                </button>
              </div>
            {/if}
            <div class:piece-catalog={theme.settings.pieceCatalog} class:btns={!theme.settings.pieceCatalog}>
              {#each catalogOptions as opt (opt.kind)}
                <button
                  class="secondary {pieceKind === opt.kind ? 'selected' : ''}"
                  aria-pressed={pieceKind === opt.kind}
                  title={opt.description}
                  on:click={() => { pieceKind = opt.kind; }}
                >
                  {#if theme.settings.pieceCatalog}
                    {#if pieceFile(opt.kind)}
                      <span class="piece-icon" aria-hidden="true" style:--piece-img={'url(' + pieceFile(opt.kind) + ')'}></span>
                    {:else if opt.kind === "wall"}
                      <span class="wall-icon" aria-hidden="true"></span>
                    {:else}
                      <span class="catalog-token variant-token" aria-hidden="true">{opt.symbol}</span>
                    {/if}
                  {/if}
                  {opt.label}
                </button>
              {:else}
                <p class="hint">Nenhuma peça corresponde à busca.</p>
              {/each}
            </div>
            <div class="btns">
              {#each range(game.numPlayers) as i}
                <button
                  class="secondary {placingPlayer === i ? 'selected' : ''}"
                  title={pieceKind === "wall" ? "Parede não tem jogador" : "Peças de " + playerNameFor(game, i)}
                  disabled={pieceKind === "wall"}
                  on:click={() => { placingPlayer = i; }}
                >
                  <span class="swatch" style="background:{playerColor(game.id, i, game.playerColors)}"></span>
                  {playerNameFor(game, i)}
                </button>
              {/each}
            </div>

            <div class="btns">
              <button
                class="secondary"
                on:click={() => { saveTplOpen = !saveTplOpen; }}
                title="Salva dimensões, jogadores, posições, planos de promoção e cores dos jogadores"
              >
                💾 Salvar como modelo
              </button>
            </div>
            {#if saveTplOpen}
              <div class="tpl-save">
                <label for="tpl-name">Nome do modelo</label>
                <input
                  id="tpl-name"
                  type="text"
                  maxlength="50"
                  placeholder="ex.: 3D 5×5×5 clássico"
                  bind:value={tplName}
                />
                <span class="slot-label">Destino</span>
                <div class="tpl-scope" role="group" aria-label="Destino do modelo">
                  <button
                    type="button"
                    class={tplScope === "local" ? "selected" : ""}
                    aria-pressed={tplScope === "local"}
                    on:click={() => { tplScope = "local"; }}
                  >
                    📁 Pessoal (este navegador)
                  </button>
                  <button
                    type="button"
                    class={tplScope === "global" ? "selected" : ""}
                    aria-pressed={tplScope === "global"}
                    on:click={() => { tplScope = "global"; }}
                  >
                    🌍 Global (todos os usuários)
                  </button>
                </div>
                <p class="hint">
                  {tplScope === "local"
                    ? "Fica só no seu navegador (localStorage)."
                    : "Vai para o servidor e todos os usuários poderão selecioná-lo."}
                  Salva dimensões, número de jogadores, posições das peças, planos de promoção e cores dos jogadores.
                </p>
                <div class="btns">
                  <button on:click={saveAsTemplate} disabled={loading}>
                    Salvar modelo
                  </button>
                  <button
                    class="secondary"
                    on:click={() => { saveTplOpen = false; tplName = ""; }}
                  >
                    Cancelar
                  </button>
                </div>
              </div>
            {/if}
          </div>
        {/if}
          </div>
        {:else}
          <!-- ============ ACTIVE/FINISHED: faixa + palco + drawer ============ -->
          <header class="status-strip" aria-label={game.name}>
            <div class="strip-left">
              {#if game.cancelledAt}
                <span class="strip-result">Partida cancelada</span>
              {:else if game.status === "finished" && game.result}
                <span class="strip-result" title={resultLabel(game)}>🏆 {resultShort(game)}</span>
              {:else}
                {#if simMode}
                  <span class="slot-swatch strip-swatch" style="background:{playerColor(game.id, viewCurrentPlayer, game.playerColors)}"></span>
                  <span class="strip-turn-name">{playerNameFor(game, viewCurrentPlayer)}</span>
                  <span class="strip-badge sim">🔍 SIM</span>
                {:else}
                  <span class="slot-swatch strip-swatch" style="background:{playerColor(game.id, game.board.currentPlayer, game.playerColors)}"></span>
                  <span class="strip-turn-name">{playerNameFor(game, game.board.currentPlayer)}</span>
                  {#if isTheirTurn(game)}
                    <span class="strip-badge">⚡ Sua vez</span>
                  {/if}
                {/if}
              {/if}
              {#if simMode && viewResult}
                <span class="strip-result sim-result" title={resultLabelSim(viewResult)}>🔍 {resultLabelSim(viewResult)}</span>
              {/if}
              {#if userRole(game) !== "criador" && !simMode}
                <span class="strip-role" title="Seu papel no jogo">{roleLabel()}</span>
              {/if}
            </div>
            {#if game.status === "active" && game.time.control.kind !== "none" && !simMode}
              <div class="strip-clocks" role="timer">
                {#if dailyClockPaused}<span class="strip-role">Relógio pausado</span>{/if}
                {#each game.turnOrder as pid (pid)}
                  <span class="clock {game.board.currentPlayer === pid ? 'current' : ''} {displayMs(game.time, pid, game.board.currentPlayer, serverNowTick, game.duckChess || game.teams ? game.eliminated : undefined) === 0 ? 'flagged' : ''} {clockLowSet.has(pid) ? 'low' : ''}" title={playerNameFor(game, pid)}>
                    <span class="slot-swatch" style="background:{playerColor(game.id, pid, game.playerColors)}"></span>
                    <span class="clock-name">{playerNameFor(game, pid)}</span>
                    <strong>{formatClock(displayMs(game.time, pid, game.board.currentPlayer, serverNowTick, game.duckChess || game.teams ? game.eliminated : undefined))}</strong>
                  </span>
                {/each}
              </div>
            {/if}
            <div class="strip-right">
              {#if game.status === "active" && nextTurnGame && !simMode}
                <button
                  class="next-turn"
                  on:click={goNextTurnGame}
                  disabled={loading}
                  aria-label="Ir para o próximo jogo em que é a sua vez"
                  title="Ir para: {nextTurnGame.name}"
                >
                  ➡ Próximo jogo
                </button>
              {/if}
              {#if !mobileGameShortcuts && (!wideGamePanel || !dockVisible)}
            <button class="drawer-btn" on:click={() => openGamePanel()} aria-label="Mostrar painel da partida"
              title="Jogadas, chat e opções da partida">⋮</button>
          {/if}
            </div>
          </header>
          <div class="banner-stack">
          {#if game.status === "active" && game.drawProposal}
            <div class="strip-banner draw-line" role="status">
              🤝 {playerNameFor(game, game.drawProposal.by)} propôs um empate — {game.drawProposal.accepts.length} de {drawOthersCount(game)} aceitaram.
              {#if isDrawProposer()}
                Você pode cancelar na barra de ações do app.
              {:else}
                Aceite ou rejeite na barra de ações do app.
              {/if}
            </div>
          {/if}
          {#if turnBot && !simMode}
            <div class="strip-banner turn-line" role="status">
              🤖 {turnReserve ? "Bot reserva de" : "Vez de"} {playerNameFor(game, game.currentPlayer)} · {BOT_LEVELS[turnBot].label}.
              Até {((turnReserve ? reserveBotThinkMs(turnReserve) : turnSlot?.botThinkMs ?? defaultBotMs(turnBot)) / 1000).toLocaleString("pt-BR")} s.
              {#if turnReserve?.style}
                Estilo {BOT_STYLES[turnReserve.style].label}.
              {:else if !turnReserve && stylesEnabled && hasDeepSearch(turnBot)}
                Estilo {BOT_STYLES[turnSlot?.botStyle ?? "equilibrado"].label}.
              {/if}
              {#if botTask?.gameId === game.id}
                Calculando neste navegador.
              {:else if turnReserve}
                A jogada aguarda um PC dedicado ou um aparelho habilitado de quem ainda joga.
              {:else}
                A jogada depende de um aparelho conectado à conta do responsável.
              {/if}
            </div>
          {:else if game.status === "active" && game.waitingForEntry && game.entryDeadline && !simMode}
            <div class="strip-banner turn-line" role="status">
              Aguardando {playerNameFor(game, game.currentPlayer)} entrar até {scheduleLabel(game.entryDeadline)}. O relógio está pausado.
            </div>
          {:else if game.status === "active" && isTheirTurn(game) && !simMode}
            <div class="strip-banner turn-line" role="status">
              {#if currentIsGuest(game)}
                <span>👤</span> Vez de {playerNameFor(game, game.board.currentPlayer)} (convidado) — faça a jogada neste aparelho.
              {:else}
                <span>⚡</span> Sua vez! Clique numa peça sua e escolha o destino.
              {/if}
            </div>
          {/if}
          {#if game.cancelledAt}
            <div class="strip-banner result-line" role="status">
              {game.cancelReason === "absence" ? "Partida cancelada sem pontuação porque ninguém entrou no prazo." : "Partida cancelada sem pontuação."}
            </div>
          {:else if game.status === "finished" && game.result}
            <div class="strip-banner result-line" role="status">{resultLabel(game)}</div>
          {/if}
          {#if message || error}
            <div class="message-strip">
              {#if message}<div class="message">{message}</div>{/if}
              {#if error}<div class="message error">{error}</div>{/if}
            </div>
          {/if}
          </div>
          <div class="stage">
            {@render boardStage()}
          </div>
          {#if mobileGameShortcuts}
            <div class="mobile-game-dock">
              {#if theme.settings.quickReplay}
                {@render replayControls(true)}
              {/if}
              <nav class="mobile-game-nav" aria-label="Atalhos da partida">
                {#each gamePanels as panel (panel.id)}
                  {#if panel.id !== "chat" || user}
                    <button class="secondary" on:click={() => openGamePanel(panel.id)}>{panel.label}</button>
                  {/if}
                {/each}
              </nav>
            </div>
          {/if}

          {#snippet gamePanelContent()}
            <div class="drawer-body">
              {#if panelView === "history"}
                {#if viewHistory.length > 0}
                  {@render historyPanel()}
                {:else}
                  <p class="hint">Ainda não há jogadas.</p>
                {/if}
              {:else if panelView === "chat"}
                {@render chatPanel()}
              {:else}
                <section class="drawer-section">
                        <h3>Jogadores</h3>
                  <div class="panel-players">
                    {#each game.turnOrder as pid (pid)}
                      <div class:panel-current={viewCurrentPlayer === pid && !viewResult}>
                        <span class="slot-swatch" style:background={playerColor(game.id, pid, game.playerColors)}></span>
                        <span>{playerNameFor(game, pid)}</span>
                        {#if viewEliminated.includes(pid)}
                          <small>Eliminado</small>
                        {:else if viewCurrentPlayer === pid && !viewResult}
                          <small>Na vez</small>
                        {/if}
                      </div>
                    {/each}
                  </div>
                  {#if game.status === "active"}
                    {#each game.players.filter((slot) => slot.botLevel && !slot.reserveTakenOver && slot.userId === user?.id && !game.eliminated.includes(slot.id) && !game.time.flagged[slot.id]) as slot (slot.id)}
                      <BotTimeForm {stylesEnabled} botStyle={slot.botStyle ?? "equilibrado"} level={slot.botLevel} name={slot.name} thinkMs={slot.botThinkMs ?? defaultBotMs(slot.botLevel)}
                        maxNodes={slot.botNodeLimit ?? null} save={(ms, nodes, style) => saveBotSettings(slot.id, ms, nodes, style)} />
                    {/each}
                  {/if}
                  <p class="hint">{game.d}D · {game.sizes.join(" × ")} · {rulesLabel(game) || "Regras clássicas"}</p>
                  {#if game.duckChess}<p class="hint">{rulesSummary(game)}</p>{/if}
                </section>
                {#if game.rules.victory === "score" && (game.status === "active" || game.teams)}
                  <section class="drawer-section">
                    <h3>Placar</h3>
                    {#if game.teams}
                      <div class="scores">
                        {#each [...new Set(game.teams)] as team}
                          <strong>Time {team + 1} · {formatScore(teamScore(game.teams, viewScores, team))}</strong>
                        {/each}
                      </div>
                    {/if}
                    <div class="scores" role="status">
                      {#each game.turnOrder as pid (pid)}
                        <span
                          class="score {viewEliminated.includes(pid) ? "out" : ""} {pid === viewCurrentPlayer ? "current" : ""}"
                        >
                          <span class="slot-swatch" style="background:{playerColor(game.id, pid, game.playerColors)}"></span>
                          {playerNameFor(game, pid)}
                          <strong>{formatScore(viewScores[pid] ?? 0)}</strong>
                          {#if viewEliminated.includes(pid)}
                            (eliminado)
                          {:else}
                            {#if !playersWithKing.has(pid)} (sem rei){/if}
                            {#if viewInCheck.includes(pid)} · em xeque{/if}
                          {/if}
                        </span>
                      {/each}
                    </div>
                  </section>
                {/if}
                {#if isParticipant(game, user) && game.status !== "finished"}
                  <section class="drawer-section">
                    {@render playerAppearance(game.id)}
                  </section>
                {/if}
              {/if}
            </div>
          {/snippet}

          {#if wideGamePanel && dockVisible}
            <aside class="game-dock" aria-label="Painel da partida">
              <div class="drawer-head">
                <span class="drawer-title" title={game.name}>{game.name}</span>
                <button class="drawer-close" on:click={() => (dockVisible = false)}
                  aria-label="Recolher painel da partida" title="Recolher painel da partida">›</button>
              </div>
              {@render gamePanelTabs()}
              {@render gamePanelContent()}
            </aside>
          {:else if drawerOpen}
            <dialog class="drawer" aria-label="Painel da partida" use:showGameDrawer
              on:click={closeGameDrawerOnBackdrop} on:close={() => (drawerOpen = false)}>
              <div class="drawer-head">
                <span class="drawer-title" title={game.name}>{game.name}</span>
                <form method="dialog">
                  <button class="drawer-close" aria-label="Fechar painel da partida">✕</button>
                </form>
              </div>
              {@render gamePanelTabs()}
              {@render gamePanelContent()}
            </dialog>
          {/if}
        {/if}
      </div>

    {/if}
  {/if}
</main>

<PieceHelp bind:this={pieceHelp} />

{#if user}
  <AppBar
    user={user}
    onBarSize={updateAppbarVar}
    onLogout={logout}
    onSaveUser={saveUser}
    onOpenTransfers={openTransfers}
    onAndroidOptions={android ? () => android.openOptions() : undefined}
    onOpenPasswordReset={isAdmin(user) ? () => (accountDialog = "password") : null}
    onOpenAdmin={isAdmin(user) ? () => (adminDialogOpen = true) : null}
    incomingTransfers={accountTransfers.filter((offer) => offer.toId === user?.id).length}
    showBack={game !== null || championshipsPage}
    {onBack}
    onHelp={() => pieceHelp.open(game?.d)}
    yBarSide={yBarSide}
    onYBarSideChange={setYBarSide}
    busy={loading}
    wsStatus={wsStatus}
    {botFleet} {botStats} {autoThreads}
    gameTimeControl={game ? game.time.control : null}
    actions={simMode ? [
      { label: "Sair da simulação", danger: true, on: exitSimulation, title: "Voltar ao jogo real" },
    ] : [
      ...(game?.status === "active"
        ? [{
            label: "▶ Simular",
            on: startSimulation,
            title: "Simular as próximas jogadas (qualquer jogador; local por navegador; não altera o jogo real)",
          }]
        : []),
      ...(advancedMode && canManageGame && game?.status === "pre" && !game.scheduledAt && !game.championshipModel
        ? [{
            label: "Iniciar jogo",
            on: startGame,
            disabled: !canStartGame,
            title: "Iniciar o jogo (requer todos os slots preenchidos e planos definidos)",
          }]
        : []),
      ...(game !== null && game.status === "active" && isPlayerGame() && (canVoteInGame(game, user) || canManageGame)
        ? [{
            label: "Desistir",
            danger: true,
            on: finishGame,
            title: "Desistir do jogo (unilateral) — vence o próximo jogador da vez",
          }]
        : []),
      ...(game !== null && game.status === "active" && isPlayerGame() && canVoteInGame(game, user) && !game.drawProposal
        ? [{ label: "Empate", on: proposeDraw, title: "Propor empate aos outros jogadores" }]
        : []),
      ...(game !== null && game.status === "active" && game.drawProposal && isPlayerGame() && canVoteInGame(game, user) && !isDrawProposer()
        ? [{ label: "Aceitar empate", on: acceptDraw, title: "Aceitar a proposta de empate pendente" }]
        : []),
      ...(game !== null && game.status === "active" && game.drawProposal && isPlayerGame() && canVoteInGame(game, user)
        ? [{
            label: isDrawProposer() ? "Cancelar proposta" : "Rejeitar empate",
            danger: true,
            on: rejectDraw,
            title: isDrawProposer()
              ? "Cancelar sua proposta de empate"
              : "Rejeitar a proposta de empate",
          }]
        : []),
      ...(canManageGame && (game?.status === "pre" || (game?.status === "finished" && !game.championshipId))
        ? [{ label: "Excluir", danger: true, on: deleteGame, title: "Excluir este jogo" }]
        : []),
    ]}
  />
{/if}

{#if user && isAdmin(user) && adminDialogOpen}
  <AdminDialog
    userId={user.id}
    loadAccounts={() => get("/admin/users")}
    loadRetention={() => get("/admin/game-retention")}
    changeRole={async (id, admin) => {
      await patch(`/admin/users/${id}`, { isAdmin: admin });
      if (id === user?.id) await refreshAdminRole();
    }}
    mergeAccounts={async (fromId, toId) => {
      const wasSource = user?.id === fromId;
      await post("/admin/users/merge", { fromId, toId });
      if (wasSource) {
        if (user?.id === fromId) logout();
        authError = "Sua conta foi mesclada. Entre com a conta de destino.";
        return;
      }
      await Promise.all([refreshGames(), refreshGame(), refreshTemplates(), refreshTransfers()]);
    }}
    saveRetention={(retention) => patch("/admin/game-retention", retention)}
    onClose={() => (adminDialogOpen = false)}
  />
{/if}

{#if user && accountDialog}
  <AccountDialog
    mode={accountDialog}
    userId={user.id}
    isAdmin={isAdmin(user)}
    offers={accountTransfers}
    onClose={() => (accountDialog = null)}
    loadAccounts={async () => {
      const accounts = await get<UserSummary[]>("/users");
      return accountDialog === "password" && !user?.isRootAdmin
        ? accounts.filter((account) => account.name.toLowerCase() !== "admin") : accounts;
    }}
    sendOffer={sendTransfer}
    acceptOffer={acceptTransfer}
    removeOffer={removeTransfer}
    resetPassword={async (id, password) => { await patch(`/users/${id}/password`, { password }); }}
  />
{/if}

{#if user !== null && pwChangeOpen}
  <div class="pw-overlay">
    <div class="pw-modal">
      <h2>Trocar a senha</h2>
      <p class="hint">
        A conta <strong>admin</strong> ainda usa a senha padrão. Recomenda-se
        trocá-la por uma só sua.
      </p>
      <form
        class="form"
        on:submit={(e) => {
          e.preventDefault();
          savePwChange();
        }}
      >
        <label for="pw-new">Nova senha</label>
        <input
          id="pw-new"
          type="password"
          bind:value={newPw}
          placeholder="mínimo de 6 caracteres"
          autocomplete="new-password"
        />
        <label for="pw-confirm">Confirmar nova senha</label>
        <input
          id="pw-confirm"
          type="password"
          bind:value={newPwConfirm}
          placeholder="repete a senha"
          autocomplete="new-password"
        />
        {#if pwChangeError}
          <div class="message error">{pwChangeError}</div>
        {/if}
        <div class="btns">
          <button type="submit" disabled={pwChanging}>Salvar nova senha</button>
          <button class="secondary" type="button" on:click={closePwChange}>
            Mais tarde
          </button>
        </div>
      </form>
    </div>
  </div>
{/if}
