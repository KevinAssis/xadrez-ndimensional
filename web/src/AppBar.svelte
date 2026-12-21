<script lang="ts">
  import AndroidApkUpdate from "./AndroidApkUpdate.svelte";
  import { onDestroy, onMount } from "svelte";
  import ColorRow from "./ColorRow.svelte";
  import {
    loadTheme,
    saveTheme,
    applyTheme,
    dispatchThemeEvent,
    THEME_EVENT,
    DEFAULT_THEME,
    DEFAULT_SETTINGS,
    type ThemeConfig,
    type InterfaceTheme,
  } from "./theme.js";
  import { POLL_MIN_MS, POLL_MAX_MS, pollPatternMs, effectivePollMs } from "./poll.js";
  import type { TimeControl } from "@core";
  import { preferDevice, type WsStatus } from "./ws.js";
  import type { AnalysisStats, Fleet } from "@core/continuous";
  export let botFleet: Fleet | undefined;
  export let botStats: AnalysisStats | undefined;
  export let autoThreads: number;
  export let onBarSize: () => void;
  const deviceNames: Record<string,string> = { web: "Navegador", pc: "PC", android: "Android", termux: "Termux" };

  type User = { id: string; name: string; createdAt: string };

  // NOTE: usa `export let` (legacy mode) de propósito — este build do Svelte
  // entra em "runes mode" assim que aparece qualquer rune (ex.: $props()), e no
  // runes mode um `let` comum NÃO vira estado reativo (e $state não está
  // exportado). O legado (App.svelte, que não tem rune) converte `let` puros
  // em estado (mutable_source). Manter AppBar no legacy mode para menuOpen/
  // settingsOpen/themeTab reagirem.
  export let user: User;
  export let onLogout: () => void;
  export let onSaveUser: (name: string, password: string) => void;
  export let onAndroidOptions: (() => void) | undefined = undefined;
  export let onOpenTransfers: () => void;
  export let onOpenPasswordReset: (() => void) | null = null;
  export let onOpenAdmin: (() => void) | null = null;
  export let incomingTransfers = 0;
  export let showBack: boolean = false;
  export let onBack: () => void;
  export let onHelp: () => void;
  export let yBarSide: "left" | "right" = "right";
  export let onYBarSideChange: (s: "left" | "right") => void;
  // Ações do jogo aberto (entre a seta de voltar e o nome do usuário).
  // O App decide quais aparecem (iniciar/desistir/empate/aceitar/rejeitar/
  // excluir conforme o estado). Medição em tempo real: se não cabem, os
  // que sobrarem vão para o menu ⋮ (ver measureActions).
  type BarAction = {
    label: string;
    on: () => void;
    danger?: boolean;
    disabled?: boolean;
    title?: string;
  };
  export let actions: BarAction[] = [];
  export let busy: boolean = false;
  // Relógio do jogo aberto (null = lista de jogos) — o padrão do relógio só se
  // aplica a jogos com tempo cronometrado.
  export let gameTimeControl: TimeControl | null = null;
  // Status da conexão WebSocket ("connecting" | "live" | "offline") —
  // a tela atualiza em tempo quase real enquanto live.
  export let wsStatus: WsStatus = "connecting";

  let menuOpen = false;
  let settingsOpen = false;
  let themeTab = "board"; // "board" | "interface"
  let theme: ThemeConfig = loadTheme();
  // Acordeão das linhas de cor: só uma aberta de cada vez.
  let openRow: string | null = null;
  function toggleRow(key: string): void {
    openRow = openRow === key ? null : key;
  }

  let editOpen = false;
  let editName = "";
  let editPassword = "";
  let editError = "";
  let editLoading = false;

  let userWrap: HTMLElement | null = null;
  let settingsWrap: HTMLElement | null = null;
  let actionsWrap: HTMLElement | null = null;
  let innerEl: HTMLElement | null = null;
  let actionsOpen = false;
  // Quantos botões de ação cabem inline (o resto vai para o menu ⋮).
  let inlineCount = 2;
  // Larguras já medidas por rótulo (botão oculto não tem offsetWidth).
  const btnWidths = new Map<string, number>();

  /** Reserva o espaço dos controles fixos e do menu antes de exibir ações. */
  function measureActions(): void {
    if (!actionsWrap || !innerEl) return;
    const el = innerEl;
    const width = (sel: string) => el.querySelector<HTMLElement>(sel)?.offsetWidth ?? 0;
    const css = getComputedStyle(el);
    const gap = parseFloat(css.columnGap);
    const budget = el.clientWidth - parseFloat(css.paddingLeft) - parseFloat(css.paddingRight) -
      width(".back-btn") - width(".ws-chip") - width(".user-wrap") - width(".settings-wrap") -
      width(".help-btn") - width(".notifications-btn") -
      Math.max(0, el.children.length - 1) * gap;
    const overflowWidth = width(".overflow-btn") || 34;
    for (const button of actionsWrap.querySelectorAll<HTMLButtonElement>(".inline-btn")) {
      if (button.offsetWidth > 0 && button.textContent) btnWidths.set(button.textContent, button.offsetWidth);
    }
    let used = 0;
    let fit = 0;
    for (const action of actions) {
      const buttonWidth = btnWidths.get(action.label) ?? action.label.length * 8 + 24;
      const next = used + buttonWidth + (fit === 0 ? 0 : 8);
      const reserve = fit + 1 < actions.length ? overflowWidth + 8 : 0;
      if (next + reserve > budget) break;
      used = next;
      fit++;
    }
    inlineCount = fit;
  }
  function onBarResize(): void {
    requestAnimationFrame(() => {
      measureActions();
      onBarSize();
    });
  }
  // Re-medir quando as ações mudarem (ex.: estado do jogo muda → botões novos).
  $: if (actions.length > 0) requestAnimationFrame(measureActions);

  function closeAll(): void {
    menuOpen = false;
    settingsOpen = false;
    actionsOpen = false;
    editOpen = false;
    editError = "";
  }

  function onUserClick(): void {
    menuOpen = !menuOpen;
    settingsOpen = false;
  }

  function onSettingsClick(): void {
    settingsOpen = !settingsOpen;
    menuOpen = false;
  }

  function onDocClick(e: MouseEvent): void {
    const target = e.target as Node;
    if (userWrap && userWrap.contains(target)) return;
    if (settingsWrap && settingsWrap.contains(target)) return;
    if (actionsWrap && actionsWrap.contains(target)) return;
    closeAll();
  }

  function onLogoutClick(): void {
    closeAll();
    onLogout();
  }

  function onKeydown(e: KeyboardEvent): void {
    if (e.key === "Escape") closeAll();
  }

  // ---------- Edição de conta (nome + senha) ----------
  function openUserEdit(): void {
    editOpen = true;
    editName = user.name;
    editPassword = "";
    editError = "";
    editLoading = false;
  }
  function closeUserEdit(): void {
    editOpen = false;
    editError = "";
  }
  async function submitUserEdit(): Promise<void> {
    editLoading = true;
    editError = "";
    try {
      await onSaveUser(editName, editPassword);
      closeUserEdit();
    } catch (e) {
      editError = e instanceof Error ? e.message : "erro";
    } finally {
      editLoading = false;
    }
  }
  type CoordMode = "single" | "expanded";
  function setCoordShow(mode: CoordMode, value: boolean): void {
    theme.coords[mode].show = value;
    commitTheme();
  }
  function setCoordFg(mode: CoordMode, value: string): void {
    theme.coords[mode].fg = value;
    commitTheme();
  }
  function setCoordBg(mode: CoordMode, value: string | null): void {
    theme.coords[mode].bg = value;
    commitTheme();
  }
  function setCoordAlign(mode: CoordMode, value: string): void {
    if (
      value === "tr" ||
      value === "tl" ||
      value === "bl" ||
      value === "br"
    ) {
      theme.coords[mode].align = value;
      commitTheme();
    }
  }

  // ---------- Comportamento (som de peça + confirmação da jogada) ----------
  function setMoveSound(value: boolean): void {
    theme.settings.moveSound = value;
    commitTheme();
  }
  function setConfirmRequired(value: boolean): void {
    theme.settings.confirmRequired = value;
    commitTheme();
  }
  function setAutoNextGame(value: boolean): void {
    theme.settings.autoNextGame = value;
    commitTheme();
  }

  // ---------- Intervalo de atualização da tela do jogo ----------
  // Mínimo entre o padrão do relógio e a configuração pessoal.
  $: pollPattern = pollPatternMs(gameTimeControl);
  $: pollEffective = effectivePollMs(theme.settings.pollIntervalMs, gameTimeControl);
  function setPollInterval(ms: number): void {
    theme.settings.pollIntervalMs = Math.min(POLL_MAX_MS, Math.max(POLL_MIN_MS, ms));
    commitTheme();
  }

  // ---------- Tema (cores de interface, tabuleiro e jogadores) ----------
  function commitTheme(): void {
    saveTheme(theme);
    applyTheme(theme);
    dispatchThemeEvent();
  }

  function setInterfaceColor(key: keyof InterfaceTheme, value: string): void {
    theme.interface[key] = value;
    commitTheme();
  }

  type BoardColorKey =
    | "light"
    | "dark"
    | "viewport"
    | "move"
    | "capture"
    | "destination"
    | "wall"
    | "duck"
    | "lastMoveOrigin"
    | "lastMoveDest";
  function setBoardColor(key: BoardColorKey, value: string): void {
    theme.board[key] = value;
    commitTheme();
  }
  function setBoardFlag(key: "showLastMoveHighlight", value: boolean): void {
    theme.board[key] = value;
    commitTheme();
  }

  // Restaura o tema padrão (interface, tabuleiro, coordenadas e ajustes).
  function resetTheme(): void {
    if (!confirm("Restaurar o tema padrão? Suas cores personalizadas serão substituídas.")) return;
    theme = {
      interface: { ...DEFAULT_THEME.interface },
      board: { ...DEFAULT_THEME.board },
      coords: {
        single: { ...DEFAULT_THEME.coords.single },
        expanded: { ...DEFAULT_THEME.coords.expanded },
      },
      settings: { ...DEFAULT_SETTINGS },
    };
    commitTheme();
  }

  // Mantém o painel em sincronia com mudanças de tema feitas fora dele
  // (o evento é disparado pelo próprio commitTheme também — o reassign com
  // os mesmos valores é inofensivo).
  function onThemeEvent(e: Event): void {
    theme = (e as CustomEvent<ThemeConfig>).detail;
  }

  function fmtPollInterval(ms: number): string {
    const s = ms / 1000;
    return (s % 1 === 0 ? s.toFixed(0) : s.toFixed(1)) + "s";
  }

  let resizeObs: ResizeObserver | null = null;
  onMount(() => {
    document.addEventListener("click", onDocClick);
    document.addEventListener("keydown", onKeydown);
    document.addEventListener(THEME_EVENT, onThemeEvent);
    window.addEventListener("resize", onBarResize);
    if (innerEl) {
      resizeObs = new ResizeObserver(onBarResize);
      resizeObs.observe(innerEl);
      if (innerEl.parentElement) resizeObs.observe(innerEl.parentElement);
    }
    measureActions();
  });

  onDestroy(() => {
    document.removeEventListener("click", onDocClick);
    document.removeEventListener("keydown", onKeydown);
    document.removeEventListener(THEME_EVENT, onThemeEvent);
    window.removeEventListener("resize", onBarResize);
    resizeObs?.disconnect();
  });
</script>

<div class="appbar" class:android-appbar={!!onAndroidOptions}>
  {#if onAndroidOptions}<AndroidApkUpdate />{/if}
  <div class="appbar-inner" bind:this={innerEl}>
    {#if showBack}
      <button
        class="back-btn"
        on:click={onBack}
        aria-label="Voltar à lista de jogos"
        title="Voltar à lista de jogos"
      >
        ←
      </button>
    {/if}

    <span
      class="ws-chip"
      class:live={wsStatus === "live"}
      class:offline={wsStatus !== "live"}
      title={wsStatus === "live" ? "Conexão ao vivo — atualizações quase instantâneas" : wsStatus === "connecting" ? "Conexão em reconexão…" : "Conexão perdida — atualização a cada " + fmtPollInterval(pollEffective)}
    >{#if wsStatus === "live"}● Ao vivo{:else if wsStatus === "connecting"}… Reconectando{:else}↻ {fmtPollInterval(pollEffective)}{/if}</span>

    {#if actions.length > 0}
    <div class="bar-actions" bind:this={actionsWrap}>
      {#each actions as a, i (a.label)}
        {#if i < inlineCount}
          <button
            class="bar-btn inline-btn {a.danger ? 'danger' : ''}"
            on:click={a.on}
            disabled={busy || a.disabled}
            title={a.title ?? a.label}
          >
            {a.label}
          </button>
        {/if}
      {/each}
      {#if actions.length > inlineCount}
        <button
          class="icon-btn overflow-btn"
          on:click={() => { actionsOpen = !actionsOpen; }}
          aria-label="Mais ações do jogo"
          aria-expanded={actionsOpen}
        >
          ⋮
        </button>
      {/if}
      {#if actionsOpen && actions.length > inlineCount}
        <div class="menu actions-menu">
          {#each actions as a, i (a.label)}
            {#if i >= inlineCount}
              <button
                class="menu-item {a.danger ? 'danger' : ''}"
                disabled={busy || a.disabled}
                on:click={() => { actionsOpen = false; a.on(); }}
                title={a.title}
              >
                {a.label}
              </button>
            {/if}
          {/each}
        </div>
      {/if}
    </div>
    {/if}

    <div class="user-wrap" bind:this={userWrap}>
      <button
        class="user-btn"
        on:click={onUserClick}
        aria-label={"Opções da conta de " + user.name}
        aria-haspopup="true"
        aria-expanded={menuOpen}
        title="Opções da conta"
      >
        <span class="user-avatar" aria-hidden="true">👤</span>
        <span class="user-name">{user.name}</span>
        <span class="caret" aria-hidden="true">▾</span>
      </button>

      {#if menuOpen}
        <div class="menu">
          <button class="menu-item" on:click={openUserEdit}>
            ✏️ Editar conta
          </button>
          {#if editOpen}
            <div class="menu-edit">
              <form class="menu-edit-form" on:submit={submitUserEdit}>
                <label for="edit-name" class="menu-edit-label">Nome</label>
                <input
                  id="edit-name"
                  class="menu-edit-input"
                  type="text"
                  bind:value={editName}
                  autocomplete="off"
                  maxlength="50"
                />
                <label for="edit-password" class="menu-edit-label">Nova senha (opcional)</label>
                <input
                  id="edit-password"
                  class="menu-edit-input"
                  type="password"
                  bind:value={editPassword}
                  placeholder="mínimo 6"
                  autocomplete="new-password"
                />
                <div class="menu-edit-actions">
                  {#if !editLoading}
                    <button type="submit">Salvar</button>
                    <button type="button" on:click={closeUserEdit}>Cancelar</button>
                  {:else}
                    <span class="menu-edit-hint">Salvando…</span>
                  {/if}
                </div>
                {#if editError}
                  <span class="menu-edit-error">{editError}</span>
                {/if}
              </form>
            </div>
          {/if}
          <button class="menu-item" on:click={() => { closeAll(); onOpenTransfers(); }}>
            Transferir jogos{incomingTransfers ? ` (${incomingTransfers})` : ""}
          </button>
          {#if onAndroidOptions}
            <button class="menu-item" on:click={() => { closeAll(); onAndroidOptions?.(); }}>
              Servidor, bots e avisos
            </button>
          {/if}
          {#if onOpenPasswordReset}
            <button class="menu-item" on:click={() => { closeAll(); onOpenPasswordReset?.(); }}>
              Redefinir senha de outra conta
            </button>
          {/if}
          {#if onOpenAdmin}
            <button class="menu-item" on:click={() => { closeAll(); onOpenAdmin?.(); }}>
              Administração
            </button>
          {/if}
          <button class="menu-item danger" on:click={onLogoutClick}>
            Sair
          </button>
        </div>
      {/if}
    </div>

    <button class="icon-btn help-btn" aria-label="Ajuda das peças" title="Ajuda das peças"
      on:click={() => { closeAll(); onHelp(); }}>?</button>

    {#if onAndroidOptions}
      <button
        class="icon-btn notifications-btn"
        aria-label="Notificações"
        title="Servidor, bots e avisos"
        on:click={() => { closeAll(); onAndroidOptions?.(); }}
      ><span aria-hidden="true">🔔</span></button>
    {/if}

    <div class="settings-wrap" bind:this={settingsWrap}>
      <button
        class="icon-btn"
        on:click={onSettingsClick}
        aria-expanded={settingsOpen}
        aria-label="Configurações"
        title="Configurações"
      >
        ⚙
      </button>

      {#if settingsOpen}
        <div class="menu settings-panel">
          <p class="panel-title">Configurações</p>

          <div class="panel-row">
            <span class="panel-label">Barra Y</span>
            <span class="seg">
              <button
                class="opt {yBarSide === "left" ? "on" : ""}"
                on:click={() => onYBarSideChange("left")}
                aria-pressed={yBarSide === "left"}
              >
                Esquerda
              </button>
              <button
                class="opt {yBarSide === "right" ? "on" : ""}"
                on:click={() => onYBarSideChange("right")}
                aria-pressed={yBarSide === "right"}
              >
                Direita
              </button>
            </span>
          </div>

          <div class="tab-row">
            <button
              class="tab {themeTab === "board" ? "on" : ""}"
              on:click={() => { themeTab = "board"; }}
            >
              Tabuleiro
            </button>
            <button
              class="tab {themeTab === "interface" ? "on" : ""}"
              on:click={() => { themeTab = "interface"; }}
            >
              Interface
            </button>
          </div>

          {#if themeTab === "board"}
            <div class="panel-section">
              <ColorRow
                label="Quadrado claro"
                value={theme.board.light}
                open={openRow === "b-light"}
                on:toggle={() => toggleRow("b-light")}
                on:change={(e) => setBoardColor("light", e.detail)}
              />
              <ColorRow
                label="Quadrado escuro"
                value={theme.board.dark}
                open={openRow === "b-dark"}
                on:toggle={() => toggleRow("b-dark")}
                on:change={(e) => setBoardColor("dark", e.detail)}
              />
              <ColorRow
                label="Fundo do tabuleiro"
                value={theme.board.viewport}
                open={openRow === "b-viewport"}
                on:toggle={() => toggleRow("b-viewport")}
                on:change={(e) => setBoardColor("viewport", e.detail)}
              />
              <ColorRow
                label="Casas de movimento"
                value={theme.board.move}
                open={openRow === "b-move"}
                on:toggle={() => toggleRow("b-move")}
                on:change={(e) => setBoardColor("move", e.detail)}
              />
              <ColorRow
                label="Casas de captura"
                value={theme.board.capture}
                open={openRow === "b-capture"}
                on:toggle={() => toggleRow("b-capture")}
                on:change={(e) => setBoardColor("capture", e.detail)}
              />
              <ColorRow
                label="Casa de destino (jogada pendente)"
                value={theme.board.destination}
                open={openRow === "b-dest"}
                on:toggle={() => toggleRow("b-dest")}
                on:change={(e) => setBoardColor("destination", e.detail)}
              />
              <ColorRow
                label="Parede (casa preenchida)"
                value={theme.board.wall}
                open={openRow === "b-wall"}
                on:toggle={() => toggleRow("b-wall")}
                on:change={(e) => setBoardColor("wall", e.detail)}
              />
              <ColorRow
                label="Pato"
                value={theme.board.duck}
                open={openRow === "b-duck"}
                on:toggle={() => toggleRow("b-duck")}
                on:change={(e) => setBoardColor("duck", e.detail)}
              />
              <div class="color-row">
                <span class="color-label">Destacar o último movimento</span>
                <input
                  type="checkbox"
                  checked={theme.board.showLastMoveHighlight}
                  on:change={() => setBoardFlag("showLastMoveHighlight", !theme.board.showLastMoveHighlight)}
                  aria-label="Destacar o último movimento"
                />
              </div>
              {#if theme.board.showLastMoveHighlight}
                <ColorRow
                  label="Origem do último movimento"
                  value={theme.board.lastMoveOrigin}
                  open={openRow === "b-lm-origin"}
                  on:toggle={() => toggleRow("b-lm-origin")}
                  on:change={(e) => setBoardColor("lastMoveOrigin", e.detail)}
                />
                <ColorRow
                  label="Destino do último movimento"
                  value={theme.board.lastMoveDest}
                  open={openRow === "b-lm-dest"}
                  on:toggle={() => toggleRow("b-lm-dest")}
                  on:change={(e) => setBoardColor("lastMoveDest", e.detail)}
                />
              {/if}
              {#each [
                ["single", "slice único"],
                ["expanded", "tabuleiro expandido"],
              ] as [CoordMode, string][] as [mode, coordLabel] (mode)}
                <div class="color-row">
                  <span class="color-label">Mostrar coordenadas — {coordLabel}</span>
                  <input
                    type="checkbox"
                    checked={theme.coords[mode].show}
                    on:change={() => setCoordShow(mode, !theme.coords[mode].show)}
                    aria-label="Mostrar coordenadas ({coordLabel})"
                  />
                </div>

                {#if theme.coords[mode].show}
                  <p class="section-title">Coordenadas — {coordLabel}</p>
                  <ColorRow
                    label="Cor do texto"
                    value={theme.coords[mode].fg}
                    open={openRow === "c-" + mode + "-fg"}
                    on:toggle={() => toggleRow("c-" + mode + "-fg")}
                    on:change={(e) => setCoordFg(mode, e.detail)}
                  />
                  <ColorRow
                    label="Fundo (arredondado)"
                    value={theme.coords[mode].bg ?? "#9ca3af"}
                    clearable
                    open={openRow === "c-" + mode + "-bg"}
                    on:toggle={() => toggleRow("c-" + mode + "-bg")}
                    on:change={(e) => setCoordBg(mode, e.detail)}
                    on:clear={() => setCoordBg(mode, null)}
                  />
                  <div class="color-row">
                    <span class="color-label">Alinhamento</span>
                    <select
                      class="align-select"
                      value={theme.coords[mode].align}
                      on:change={(e) => setCoordAlign(mode, (e.target as HTMLSelectElement).value)}
                      aria-label="Alinhamento das coordenadas ({coordLabel})"
                    >
                      <option value="tr">Sup. direito</option>
                      <option value="tl">Sup. esquerdo</option>
                      <option value="bl">Inf. esquerdo</option>
                      <option value="br">Inf. direito</option>
                    </select>
                  </div>
                {/if}
              {/each}
            </div>
          {:else if themeTab === "interface"}
            <div class="panel-section">
              {#each ([
                ["modernInterface", "Visual moderno"],
                ["desktopGamePanel", "Painel lateral em telas largas"],
                ["mobileGameShortcuts", "Atalhos da partida no celular"],
                ["quickReplay", "Replay ao lado do tabuleiro"],
                ["gameFilters", "Busca e filtros de jogos"],
                ["pieceCatalog", "Catálogo visual de peças"],
                ["moveMarkers", "Marcadores nas casas de destino"],
              ] as const) as [key, label] (key)}
                <label class="color-row">
                  <span class="color-label">{label}</span>
                  <input type="checkbox" checked={theme.settings[key]} on:change={(event) => {
                    theme.settings[key] = event.currentTarget.checked;
                    commitTheme();
                  }} />
                </label>
              {/each}
              {#each [
                ["bg", "Página"],
                ["card", "Cartões"],
                ["text", "Texto"],
                ["muted", "Texto suave"],
                ["primary", "Botões"],
                ["secondary", "Secundário"],
                ["subtle", "Suave"],
                ["danger", "Perigo"],
                ["confirm", "Confirmar"],
              ] as [keyof InterfaceTheme, string][] as [key, labelText] (key)}
                <ColorRow
                  label={labelText}
                  value={theme.interface[key]}
                  open={openRow === "i-" + key}
                  on:toggle={() => toggleRow("i-" + key)}
                  on:change={(e) => setInterfaceColor(key, e.detail)}
                />
              {/each}

              <p class="section-title" style="margin-top: 10px">Comportamento</p>
              <div class="color-row">
                <span class="color-label">Som ao mover/colocar peça</span>
                <input
                  type="checkbox"
                  checked={theme.settings.moveSound}
                  on:change={() => setMoveSound(!theme.settings.moveSound)}
                  aria-label="Som ao mover ou colocar peça"
                />
              </div>
              <div class="color-row">
                <span class="color-label">Exigir confirmação da jogada</span>
                <input
                  type="checkbox"
                  checked={theme.settings.confirmRequired}
                  on:change={() => setConfirmRequired(!theme.settings.confirmRequired)}
                  aria-label="Exigir confirmação da jogada"
                />
              </div>
              <p class="panel-hint">
                Desligado (padrão): as jogadas comuns são executadas ao selecionar
                o destino. Se houver opções de promoção, escolha a peça.
                Ligado: clique em "Confirmar" para concluir a jogada.
              </p>
              <div class="color-row">
                <span class="color-label">Pular para o próximo jogo automaticamente</span>
                <input
                  type="checkbox"
                  checked={theme.settings.autoNextGame}
                  on:change={() => setAutoNextGame(!theme.settings.autoNextGame)}
                  aria-label="Pular para o próximo jogo automaticamente"
                />
              </div>
              <p class="panel-hint">
                Ao concluir a sua jogada, o app abre o próximo jogo ativo em
                que é a sua vez (se houver; senão fica na tela atual).
              </p>

              <section class="services">
                <h3>Serviços de bots</h3>
                <label><input type="checkbox" bind:checked={theme.settings.botEnabled} on:change={() => queueMicrotask(commitTheme)} />
                  Jogar por esta aba</label>
                {#if theme.settings.botEnabled}
                  <label><input type="checkbox" bind:checked={theme.settings.botMemory} on:change={() => queueMicrotask(commitTheme)} />
                    Reaproveitar análises dos bots</label>
                  {#if theme.settings.botMemory}
                    <label><input type="checkbox" bind:checked={theme.settings.botPonder} on:change={() => queueMicrotask(commitTheme)} />
                      Antecipar respostas dos adversários</label>
                    {#if theme.settings.botPonder}
                      <label>Enquanto aguarda
                        <select aria-label="Duração da antecipação" bind:value={theme.settings.botContinuous} on:change={() => queueMicrotask(commitTheme)}>
                          <option value={false}>1,5 s após jogar</option>
                          <option value={true}>Contínua</option>
                        </select>
                      </label>
                      {#if theme.settings.botContinuous}
                        <label>Processos simultâneos
                          <select aria-label="Processos simultâneos" bind:value={theme.settings.botThreads} on:change={() => queueMicrotask(commitTheme)}>
                            <option value={0}>Auto ({autoThreads})</option>
                            {#each Array.from({length: 32}, (_, i) => i+1) as n}
                              <option value={n}>{n}</option>
                            {/each}
                          </select>
                        </label>
                        <p class="panel-hint">Divide a CPU entre os bots, inclusive durante outros turnos. Pode elevar o consumo e aquecer o aparelho.</p>
                        {#if botStats}
                          <p class="counts">{botStats.running} em cálculo · {botStats.slots} {botStats.slots === 1 ? "vaga" : "vagas"} em espera<br />
                            {botStats.ready} {botStats.ready === 1 ? "previsão pronta" : "previsões prontas"} · {botStats.hits} {botStats.hits === 1 ? "acerto" : "acertos"}</p>
                        {/if}
                      {:else}
                        <p class="panel-hint">Até duas respostas após passar a vez a uma pessoa com a aba visível.</p>
                      {/if}
                    {/if}
                  {/if}
                  <p class="panel-hint">Memória e antecipação para níveis 4 e 5, exceto Pato. O limite de tempo da vaga vale na sua vez.</p>
                {/if}
                <h4>Aparelhos desta conta</h4>
                {#if botFleet}
                  {#each botFleet.devices as item, index}
                    <div class="device">
                      <span>{deviceNames[item.device]} {index + 1}{item.id === botFleet.self ? " · aqui" : ""}
                        <small>{!item.enabled ? "Pausado" : item.game ? "Jogando" : "Disponível"}{item.continuous && item.enabled ? " · contínuo" : ""}{item.enabled ? " · CPU × " + item.threads : ""}</small>
                      </span>
                      {#if item.enabled}
                        <button aria-pressed={botFleet.preferred === item.id} on:click={() => preferDevice(item.id)}>
                          {botFleet.preferred === item.id ? "Preferido" : "Priorizar"}
                        </button>
                      {/if}
                    </div>
                  {/each}
                  {#if botFleet.preferred}
                    <button on:click={() => preferDevice(null)}>Voltar à seleção automática</button>
                  {:else}
                    <p class="panel-hint">Prioridade automática para PC, Termux, Android e navegador, nessa ordem.</p>
                  {/if}
                {:else}
                  <p class="panel-hint">Aguardando a lista de serviços do servidor.</p>
                {/if}
              </section>

              <p class="section-title" style="margin-top: 10px">Atualização da tela</p>
              <div class="color-row">
                <span class="color-label">Intervalo personalizado</span>
                <span class="poll-value">{(theme.settings.pollIntervalMs / 1000).toFixed(1)}s</span>
              </div>
              <input
                type="range"
                class="poll-slider"
                min={POLL_MIN_MS}
                max={POLL_MAX_MS}
                step="500"
                value={theme.settings.pollIntervalMs}
                on:input={(e) => setPollInterval(Number((e.target as HTMLInputElement).value))}
                aria-label="Intervalo personalizado de atualização da tela (mínimo 0,5s, máximo 5s)"
              />
              <div class="poll-hint">
                <span>Padrão do relógio: {(pollPattern / 1000).toFixed(1)}s</span>
                <span>
                  Efetivo agora: <strong>{(pollEffective / 1000).toFixed(1)}s</strong>
                  {#if pollEffective < theme.settings.pollIntervalMs}
                    <em>(relógio deste jogo — padrão menor vence)</em>
                  {/if}
                </span>
              </div>
              <p class="panel-hint">
                Atualizações em tempo quase real via WebSocket — o intervalo
                abaixo só é usado como fallback quando a conexão cai. Jogos
                com tempo total &lt; 1h ou por jogada &lt; 1min usam o mínimo
                (0,5s) — vale o menor entre a sua configuração e o padrão do
                relógio.
              </p>
            </div>
          {/if}

          <div class="panel-actions" style="margin-top: 10px">
            <button class="panel-action" on:click={resetTheme}>↺ Restaurar padrões</button>
          </div>

          <p class="panel-hint">
            Salvo neste navegador. As cores dos jogadores são por jogo — na tela do jogo.
          </p>
        </div>
      {/if}
    </div>
  </div>
</div>

<style>
  .services { font-family: system-ui, sans-serif; margin: 14px 0; padding: 12px; border: 1px solid var(--ui-secondary); border-radius: 12px; }
  .services h3, .services h4 { font-size: 14px; margin: 0 0 9px; }
  .services h4 { margin-top: 16px; }
  .services label, .device { display: flex; gap: 8px; align-items: center; font-size: 13px; margin: 9px 0; }
  .services select, .device button { margin-left: auto; }
  .services input { accent-color: var(--ui-confirm); }
  .services select, .services button { padding: 6px; font-size: 12px; border-radius: 7px; }
  .device small { display: block; color: var(--ui-muted); margin-top: 3px; }
  .device button[aria-pressed="true"] { border-color: var(--ui-confirm); color: var(--ui-confirm); }
  .counts { font-size: 12px; line-height: 1.6; font-variant-numeric: tabular-nums; }

  .appbar {
    position: fixed;
    z-index: 100;
    left: 0;
    right: 0;
    background: var(--ui-card, #fff);
    box-shadow: 0 1px 4px rgba(0, 0, 0, 0.12);
  }
  @media (min-width: 768px) {
    .appbar {
      top: 0;
    }
  }
  @media (max-width: 767px) {
    .appbar {
      bottom: 0;
    }
  }

  .appbar-inner {
    position: relative;
    max-width: 760px;
    margin: 0 auto;
    display: flex;
    align-items: center;
    gap: 12px;
    padding: 8px 14px;
  }

  .appbar button {
    padding: 6px 12px;
    border: none;
    border-radius: 8px;
    background: var(--ui-secondary, #e5e7eb);
    color: var(--ui-text, #111827);
    cursor: pointer;
    font-size: 0.95rem;
    font-weight: 600;
    line-height: 1;
  }
  .appbar button:hover {
    background: var(--ui-subtle, #f3f4f6);
  }
  .appbar button:focus-visible {
    outline: 2px solid var(--ui-primary, #2563eb);
    outline-offset: -1px;
  }

  .user-wrap {
    position: relative;
    margin-left: auto;
  }

  .ws-chip {
    font-size: 11px;
    font-weight: 600;
    padding: 3px 8px;
    border-radius: 999px;
    white-space: nowrap;
    line-height: 1.6;
  }
  .ws-chip.live {
    color: var(--ui-confirm);
    background: color-mix(in srgb, var(--ui-confirm) 14%, transparent);
  }
  .ws-chip.offline {
    color: var(--ui-muted);
    background: color-mix(in srgb, var(--ui-muted) 12%, transparent);
  }
  .user-btn {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    background: transparent;
    font-weight: 700;
  }
  .user-btn:hover {
    background: var(--ui-subtle, #f3f4f6);
  }
  .user-avatar {
    font-size: 1.1rem;
    line-height: 1;
  }
  .user-name {
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    max-width: 16ch;
  }
  .caret {
    font-size: 0.55rem;
    color: var(--ui-muted, #6b7280);
  }
  @media (max-width: 767px) {
    .appbar-inner { gap: 8px; }
    .user-wrap, .user-name { min-width: 0; }
    .user-btn { max-width: 100%; }
    .user-name { max-width: clamp(4ch, 24vw, 12ch); }
    .caret { transform: rotate(180deg); }
    .settings-wrap, .ws-chip, .back-btn { flex-shrink: 0; }
  }

  .help-btn, .notifications-btn { flex-shrink: 0; }
  @media (max-width: 420px) {
    .android-appbar .appbar-inner { gap: 6px; padding-inline: 8px; }
    .android-appbar .ws-chip { font-size: 0; padding: 3px 5px; }
    .android-appbar .ws-chip::after { content: "●"; font-size: 11px; }
    .android-appbar .ws-chip.offline::after { content: "↻"; }
  }

  .settings-wrap {
    position: relative;
  }

  .icon-btn {
    padding: 7px 10px;
    font-size: 1.1rem;
    line-height: 1;
    background: transparent;
  }
  .icon-btn:hover {
    background: var(--ui-subtle, #f3f4f6);
  }

  .bar-actions {
    position: relative;
    display: flex;
    align-items: center;
    gap: 8px;
  }
  .bar-btn {
    white-space: nowrap;
  }
  .bar-btn.danger {
    color: var(--ui-danger, #b91c1c);
  }
  .bar-btn.danger:hover {
    background: #fee2e2;
    color: var(--ui-danger, #b91c1c);
  }
  .overflow-btn {
    display: inline-flex;
  }
  .bar-actions .actions-menu {
    left: 0;
    right: auto;
    min-width: 180px;
  }

  .menu {
    position: absolute;
    z-index: 10;
    background: var(--ui-card, #fff);
    border: 1px solid var(--ui-secondary, #e5e7eb);
    border-radius: 10px;
    box-shadow: 0 8px 24px rgba(0, 0, 0, 0.14);
    padding: 6px;
    min-width: 130px;
  }
  @media (min-width: 768px) {
    .menu {
      top: calc(100% + 6px);
      right: 0;
    }
  }
  @media (max-width: 767px) {
    .menu {
      bottom: calc(100% + 6px);
      right: 0;
    }
  }

  .menu-item {
    display: block;
    width: 100%;
    text-align: left;
    padding: 8px 12px;
    border-radius: 8px;
    background: transparent;
    color: var(--ui-text, #111827);
    font-weight: 600;
  }
  .menu-item:hover {
    background: var(--ui-subtle, #f3f4f6);
  }
  .menu-item.danger {
    color: var(--ui-danger, #b91c1c);
  }
  .menu-item.danger:hover {
    background: #fee2e2;
    color: var(--ui-danger, #b91c1c);
  }

  .menu-edit {
    width: min(280px, calc(100vw - 24px));
    padding: 6px 0;
  }
  .menu-edit-form {
    display: flex;
    flex-direction: column;
    gap: 6px;
  }
  .menu-edit-label {
    font-size: 0.8rem;
    font-weight: 600;
    color: var(--ui-text, #111827);
  }
  .menu-edit-input {
    width: 100%;
    padding: 6px 8px;
    border: 1px solid var(--ui-secondary, #e5e7eb);
    border-radius: 6px;
    font-size: 0.9rem;
  }
  .menu-edit-actions {
    display: flex;
    gap: 6px;
  }
  .menu-edit-actions button {
    flex: 1;
    font-size: 0.85rem;
  }
  .menu-edit-hint {
    font-size: 0.8rem;
    color: var(--ui-muted, #6b7280);
    flex: 1;
    text-align: center;
  }
  .menu-edit-error {
    font-size: 0.8rem;
    color: var(--ui-danger, #b91c1c);
    margin-top: 4px;
  }
  .color-row input[type="checkbox"] {
    width: auto;
    height: 22px;
    cursor: pointer;
  }
  .align-select {
    width: auto;
    padding: 4px 8px;
    border: 1px solid var(--ui-secondary, #e5e7eb);
    border-radius: 6px;
    background: var(--ui-card, #fff);
    color: var(--ui-text, #111827);
    font-size: 0.82rem;
    cursor: pointer;
  }

  /* ---------- Painel de configurações ---------- */
  .settings-panel {
    width: min(280px, calc(100vw - 24px));
    padding: 12px;
    min-width: 0;
    /* Em telas baixas o painel rola em vez de vazar da viewport. */
    max-height: min(72vh, 640px);
    overflow-y: auto;
    overscroll-behavior: contain;
  }
  .panel-title {
    margin: 0 0 8px;
    font-size: 0.85rem;
    font-weight: 700;
    color: var(--ui-muted, #6b7280);
    text-transform: uppercase;
    letter-spacing: 0.5px;
  }
  .panel-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    margin-bottom: 8px;
  }
  .panel-label {
    font-size: 0.85rem;
    font-weight: 600;
    color: var(--ui-text, #111827);
  }
  .seg {
    display: flex;
    gap: 4px;
  }
  .seg .opt {
    padding: 4px 8px;
    border: 1px solid var(--ui-secondary, #e5e7eb);
    border-radius: 8px;
    background: var(--ui-card, #fff);
    color: var(--ui-text, #111827);
    font-size: 0.78rem;
    font-weight: 600;
    cursor: pointer;
  }
  .seg .opt:hover {
    background: var(--ui-subtle, #f3f4f6);
  }
  .seg .opt.on {
    background: var(--ui-primary, #2563eb);
    color: #fff;
    border-color: var(--ui-primary, #2563eb);
  }
  .tab-row {
    display: flex;
    gap: 4px;
    margin-bottom: 8px;
    border-bottom: 1px solid var(--ui-secondary, #e5e7eb);
    padding-bottom: 6px;
  }
  .tab {
    flex: 1;
    padding: 6px 6px;
    border: 1px solid var(--ui-secondary, #e5e7eb);
    border-radius: 8px;
    background: var(--ui-card, #fff);
    color: var(--ui-text, #111827);
    font-size: 0.78rem;
    font-weight: 600;
  }
  .tab:not(.on):hover {
    background: var(--ui-subtle, #f3f4f6);
  }
  .tab.on {
    background: var(--ui-primary, #2563eb);
    color: #fff;
    border-color: var(--ui-primary, #2563eb);
  }
  .panel-section {
    display: flex;
    flex-direction: column;
    gap: 2px;
  }
  .section-title {
    font-size: 0.8rem;
    font-weight: 700;
    color: var(--ui-muted, #6b7280);
    text-transform: uppercase;
    letter-spacing: 0.4px;
    margin: 0 0 4px;
  }
  .color-row {
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 4px 0;
    font-size: 0.82rem;
    font-weight: 600;
    color: var(--ui-text, #111827);
  }
  .color-row .color-label {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .poll-value {
    font-variant-numeric: tabular-nums;
    color: var(--ui-muted, #6b7280);
  }
  .poll-slider {
    width: 100%;
    margin: 2px 0 6px;
    accent-color: var(--ui-primary, #2563eb);
  }
  .poll-hint {
    display: flex;
    flex-direction: column;
    gap: 2px;
    padding: 4px 0 8px;
    font-size: 0.74rem;
    line-height: 1.35;
    color: var(--ui-muted, #6b7280);
  }
  .poll-hint strong {
    color: var(--ui-text, #111827);
  }
  .panel-actions {
    display: flex;
    gap: 6px;
    margin-top: 10px;
  }
  .panel-action {
    flex: 1;
    font-size: 0.8rem;
  }
  .panel-hint {
    margin: 8px 0 0;
    font-size: 0.72rem;
    color: var(--ui-muted, #6b7280);
    line-height: 1.3;
  }
</style>
