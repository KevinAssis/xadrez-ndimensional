<script lang="ts">
  import { createEventDispatcher } from "svelte";
  import { VARIANT_KINDS, VARIANT_PIECES, VARIANT_ALIASES, defaultRules, type GameRules, type ScoringPieceKind } from "@core";
  // Seletor das regras de vitória/eliminação (jogos com 3+ jogadores).
  // Props: value (GameRules). Emite `change` com o novo GameRules.
  export let value: GameRules = defaultRules();
  export let duckChess = false;
  const dispatch = createEventDispatcher();

  const VICTORIES = [
    { id: "lastKing", label: "Último rei vivo" },
    { id: "score", label: "Pontuação" },
  ];
  const FATES = [
    { id: "remove", label: "Remover do tabuleiro" },
    { id: "inert", label: "Ficar inertes (não movem, mas ocupam casa)" },
  ];
  const STALE = [
    { id: "eliminate", label: "Eliminar o jogador" },
    { id: "capture", label: "Tornar o rei capturável" },
    { id: "pass", label: "Pular a vez" },
  ];
  const KINGLESS = [
    { id: "eliminate", label: "Eliminar o jogador" },
    { id: "continue", label: "Continuar sem rei (com debuff)" },
  ];
  const CAPTURE_KINDS: { id: ScoringPieceKind; label: string; aliases?: string }[] = [
    { id: "pawn", label: "Peão" },
    { id: "knight", label: "Cavalo" },
    { id: "bishop", label: "Bispo" },
    { id: "rook", label: "Torre" },
    { id: "unicorn", label: "Unicórnio" },
    { id: "balloon", label: "Balão" },
    { id: "amazon", label: "Amazona" },
    { id: "queen", label: "Rainha" },
    ...VARIANT_KINDS.map((id) => ({ id, label: VARIANT_PIECES[id].label, aliases: VARIANT_ALIASES[id] })),
  ];

  function emit(r: GameRules): void {
    dispatch("change", r);
  }
  function setVictory(v: string): void {
    const next = { ...value, victory: v as GameRules["victory"] };
    // Em lastKing o destino do jogador sem rei não existe — zera a opção.
    if (v !== "score") next.kingless = "eliminate";
    emit(next);
  }
  function setPieceFate(f: string): void {
    emit({ ...value, pieceFate: f as GameRules["pieceFate"] });
  }
  function setStaleCheck(s: string): void {
    emit({ ...value, staleCheck: s as GameRules["staleCheck"] });
  }
  function setKingless(k: string): void {
    emit({ ...value, kingless: k as GameRules["kingless"] });
  }
  function setScoreNum(key: "check" | "multiCheck" | "checkmate", raw: string): void {
    const n = Math.max(0, Math.round(Number(raw) || 0));
    emit({ ...value, scoring: { ...value.scoring, [key]: n } });
  }
  function setMultiplier(raw: string): void {
    const n = Math.max(0, Number(raw) || 0);
    emit({
      ...value,
      scoring: { ...value.scoring, kinglessMultiplier: n },
    });
  }
  function setCapture(kind: string, raw: string): void {
    const n = Math.max(0, Math.round(Number(raw) || 0));
    emit({
      ...value,
      scoring: {
        ...value.scoring,
        capture: { ...value.scoring.capture, [kind]: n },
      },
    });
  }

  let captureSearch = "";
  function searchKey(value: string): string {
    return value.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase().trim();
  }
  $: captureKindsShown = CAPTURE_KINDS.filter((kind) =>
    searchKey([kind.label, kind.id, kind.aliases].join(" ")).includes(searchKey(captureSearch))
  );

  $: victory = value.victory;
  $: pieceFate = value.pieceFate;
  $: staleCheck = value.staleCheck;
  $: kingless = value.kingless;
</script>

<div class="rpk">
  {#if !duckChess}
  <label class="rpk-mode">
    <span>Critério de vitória</span>
    <select
      value={victory}
      on:change={(e) => setVictory((e.target as HTMLSelectElement).value)}
    >
      {#each VICTORIES as v (v.id)}
        <option value={v.id}>{v.label}</option>
      {/each}
    </select>
  </label>

  {#if victory === "lastKing"}
    <p class="rpk-hint">
      Quem elimina um rei (xeque-mate ou captura) elimina o jogador. Vence quem
      ficar como o último rei vivo.
    </p>
  {:else}
    <p class="rpk-hint">
      Pontos por capturas, xeques e eliminação de reis. Quem perde o rei:
      elimina entra fora do jogo; continuar segue sem rei, com as peças e o
      multiplicador abaixo. Vence quem tiver mais pontos quando o último rei
      sair de jogo (ou empate).
    </p>
  {/if}

  {/if}
  <label class="rpk-mode">
    <span>Peças de jogador eliminado</span>
    <select
      value={pieceFate}
      on:change={(e) => setPieceFate((e.target as HTMLSelectElement).value)}
    >
      {#each FATES as f (f.id)}
        <option value={f.id}>{f.label}</option>
      {/each}
    </select>
  </label>

  {#if !duckChess}
  <label class="rpk-mode">
    <span>Xeque parado (em xeque, sem jogada legal)</span>
    <select
      value={staleCheck}
      on:change={(e) => setStaleCheck((e.target as HTMLSelectElement).value)}
    >
      {#each STALE as s (s.id)}
        <option value={s.id}>{s.label}</option>
      {/each}
    </select>
  </label>

  {#if victory === "score"}
    <div class="rpk-score">
      <h4>Pontuação</h4>
      <div class="rpk-row">
        <span>Xeque (por jogador atingido)</span>
        <input
          type="number" min="0" step="1"
          value={value.scoring.check}
          aria-label="pontos por xeque"
          on:change={(e) => setScoreNum("check", (e.target as HTMLInputElement).value)}
        />
      </div>
      <div class="rpk-row">
        <span>Múltiplo xeque (1 jogada, 2+ reis)</span>
        <input
          type="number" min="0" step="1"
          value={value.scoring.multiCheck}
          aria-label="pontos por múltiplo xeque"
          on:change={(e) => setScoreNum("multiCheck", (e.target as HTMLInputElement).value)}
        />
      </div>
      <div class="rpk-row">
        <span>Eliminação de rei (xeque-mate)</span>
        <input
          type="number" min="0" step="1"
          value={value.scoring.checkmate}
          aria-label="pontos por eliminação de rei"
          on:change={(e) => setScoreNum("checkmate", (e.target as HTMLInputElement).value)}
        />
      </div>
      <label class="rpk-row">
        <span>Destino do jogador sem rei</span>
        <select
          value={kingless}
          aria-label="destino do jogador sem rei"
          on:change={(e) => setKingless((e.target as HTMLSelectElement).value)}
        >
          {#each KINGLESS as k (k.id)}
            <option value={k.id}>{k.label}</option>
          {/each}
        </select>
      </label>
      <div class="rpk-row">
        <span>Penalidade sem rei (multiplicador)</span>
        <input
          type="number" min="0" step="0.1"
          value={value.scoring.kinglessMultiplier}
          aria-label="multiplicador sem rei"
          on:change={(e) => setMultiplier((e.target as HTMLInputElement).value)}
        />
      </div>
      <h4>Pontos por captura</h4>
      <label class="rpk-capture-search">
        Buscar peça para pontuação
        <input type="search" bind:value={captureSearch} placeholder="Nome da peça" />
      </label>
      <div class="rpk-capture-list">
        {#each captureKindsShown as k (k.id)}
          <div class="rpk-row">
            <span>{k.label}</span>
            <input
              type="number" min="0" step="1"
              value={value.scoring.capture[k.id]}
              aria-label="pontos por capturar {k.label}"
              on:change={(e) => setCapture(k.id, (e.target as HTMLInputElement).value)}
            />
          </div>
        {:else}
          <p class="rpk-hint">Nenhuma peça corresponde à busca.</p>
        {/each}
      </div>
    </div>
  {/if}
  {/if}
</div>

<style>
  .rpk-capture-search { display: grid; gap: 4px; }
  .rpk-capture-list { max-height: min(40dvh, 19rem); overflow: auto; scrollbar-gutter: stable; }
  .rpk {
    display: flex;
    flex-direction: column;
    gap: 10px;
  }
  .rpk-mode {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }
  .rpk-mode select {
    max-width: 340px;
    padding: 6px 8px;
    border: 1px solid var(--ui-subtle);
    border-radius: 6px;
    background: var(--ui-bg);
    color: var(--ui-text);
  }
  .rpk-hint {
    margin: 0;
    font-size: 12px;
    color: var(--ui-muted);
  }
  .rpk-score {
    display: flex;
    flex-direction: column;
    gap: 8px;
    padding: 10px;
    border: 1px solid var(--ui-subtle);
    border-radius: 8px;
  }
  .rpk-score h4 {
    margin: 4px 0 0;
    font-size: 13px;
    color: var(--ui-text);
  }
  .rpk-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }
  .rpk-row input {
    width: 90px;
    padding: 6px 8px;
    border: 1px solid var(--ui-subtle);
    border-radius: 6px;
    background: var(--ui-bg);
    color: var(--ui-text);
  }
  .rpk-row select {
    max-width: 340px;
    padding: 6px 8px;
    border: 1px solid var(--ui-subtle);
    border-radius: 6px;
    background: var(--ui-bg);
    color: var(--ui-text);
  }
</style>
