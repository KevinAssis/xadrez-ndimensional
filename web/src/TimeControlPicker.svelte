<script lang="ts">
  import { createEventDispatcher } from "svelte";
  import TimeInput from "./TimeInput.svelte";
  import type { TimeControl } from "@core";
  // Seletor de controles de tempo: modo + campos por modo.
  // Props: value (TimeControl). Emite `change` com o novo TimeControl.
  export let value: TimeControl = { kind: "none" };
  const dispatch = createEventDispatcher();

  const MODES = [
    { id: "none", label: "Sem tempo" },
    { id: "hourglass", label: "Ampulheta (total, transferido aos outros)" },
    { id: "perMove", label: "Por jogada (orçamento por lance)" },
    { id: "total", label: "Tempo total da partida (estilo 10+5)" },
  ];

  function emit(c: TimeControl): void {
    dispatch("change", c);
  }
  function onMode(id: string): void {
    const base = value.kind !== "none" ? value.baseMs : 60_000;
    const delay =
      value.kind === "perMove" || value.kind === "total" ? value.delayMs : 0;
    const inc =
      value.kind === "perMove" || value.kind === "total" ? value.incrementMs : 0;
    if (id === "none") emit({ kind: "none" });
    else if (id === "hourglass") emit({ kind: "hourglass", baseMs: base });
    else if (id === "perMove")
      emit({ kind: "perMove", baseMs: base, delayMs: delay, incrementMs: inc });
    else emit({ kind: "total", baseMs: base, delayMs: delay, incrementMs: inc });
  }

  $: kind = value.kind;
  $: base = kind !== "none" ? value.baseMs : 0;
  $: delay = kind === "perMove" || kind === "total" ? value.delayMs : 0;
  $: inc = kind === "perMove" || kind === "total" ? value.incrementMs : 0;
</script>

<div class="tck">
  <label class="tck-mode">
    <span>Modo</span>
    <select value={kind} on:change={(e) => onMode((e.target as HTMLSelectElement).value)}>
      {#each MODES as m (m.id)}
        <option value={m.id}>{m.label}</option>
      {/each}
    </select>
  </label>

  {#if kind === "none"}
    <p class="tck-hint">Sem relógio: o jogo não tem limite de tempo.</p>
  {/if}

  {#if kind === "hourglass"}
    <div class="tck-row">
      <span>Tempo por jogador (total da partida)</span>
      <TimeInput
        value={base}
        ariaLabel="tempo por jogador"
        on:change={(e) => emit({ kind: "hourglass", baseMs: e.detail })}
      />
    </div>
    <p class="tck-hint">
      O tempo gasto por quem joga é transferido aos demais jogadores (a soma
      de todos não muda).
    </p>
  {/if}

  {#if kind === "perMove"}
    <div class="tck-row">
      <span>Tempo por jogada</span>
      <TimeInput value={base} ariaLabel="tempo por jogada" on:change={(e) => emit({ kind: "perMove", baseMs: e.detail, delayMs: delay, incrementMs: inc })} />
    </div>
    <div class="tck-row">
      <span>Atraso (livre, a cada jogada)</span>
      <TimeInput value={delay} allowZero ariaLabel="atraso" on:change={(e) => emit({ kind: "perMove", baseMs: base, delayMs: e.detail, incrementMs: inc })} />
    </div>
    <div class="tck-row">
      <span>Incremento (acumula a cada jogada)</span>
      <TimeInput value={inc} allowZero ariaLabel="incremento" on:change={(e) => emit({ kind: "perMove", baseMs: base, delayMs: delay, incrementMs: e.detail })} />
    </div>
    <p class="tck-hint">
      A n-ésima jogada sai com tempo por jogada + (n−1)×incremento.
    </p>
  {/if}

  {#if kind === "total"}
    <div class="tck-row">
      <span>Tempo inicial por jogador (total da partida)</span>
      <TimeInput value={base} ariaLabel="tempo inicial por jogador" on:change={(e) => emit({ kind: "total", baseMs: e.detail, delayMs: delay, incrementMs: inc })} />
    </div>
    <div class="tck-row">
      <span>Atraso (livre, a cada turno)</span>
      <TimeInput value={delay} allowZero ariaLabel="atraso" on:change={(e) => emit({ kind: "total", baseMs: base, delayMs: e.detail, incrementMs: inc })} />
    </div>
    <div class="tck-row">
      <span>Incremento (ao concluir cada jogada)</span>
      <TimeInput value={inc} allowZero ariaLabel="incremento" on:change={(e) => emit({ kind: "total", baseMs: base, delayMs: delay, incrementMs: e.detail })} />
    </div>
  {/if}
</div>

<style>
  .tck {
    display: flex;
    flex-direction: column;
    gap: 10px;
  }
  .tck-mode {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }
  .tck-mode select,
  .tck-row TimeInput {
    flex: 0 1 auto;
  }
  .tck-mode select {
    max-width: 320px;
    padding: 6px 8px;
    border: 1px solid var(--ui-subtle);
    border-radius: 6px;
    background: var(--ui-bg);
    color: var(--ui-text);
  }
  .tck-row {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: 8px;
    flex-wrap: wrap;
  }
  .tck-row span {
    padding-top: 8px;
    color: var(--ui-text);
  }
  .tck-hint {
    margin: 0;
    font-size: 12px;
    color: var(--ui-muted);
  }
</style>
