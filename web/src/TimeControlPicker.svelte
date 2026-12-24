<script lang="ts">
  import { createEventDispatcher } from "svelte";
  import TimeInput from "./TimeInput.svelte";
  import type { DailyClockPause, TimeControl } from "@core";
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
    const dailyPause = value.kind !== "none" ? value.dailyPause : undefined;
    if (id === "none") emit({ kind: "none" });
    else if (id === "hourglass") emit({ kind: "hourglass", baseMs: base, dailyPause });
    else if (id === "perMove" || id === "total") {
      emit({ kind: id, baseMs: base, delayMs: delay, incrementMs: inc, dailyPause });
    }
  }
  function updateDuration(field: "baseMs" | "delayMs" | "incrementMs", ms: number): void {
    if (value.kind === "none" || !(field in value)) return;
    emit({ ...value, [field]: ms });
  }
  function togglePause(enabled: boolean): void {
    if (value.kind === "none") return;
    const dailyPause = enabled ? { startMinute: 23 * 60, endMinute: 8 * 60 } : undefined;
    emit({ ...value, dailyPause });
  }
  function formatMinute(minute: number): string {
    const hours = String(Math.floor(minute / 60)).padStart(2, "0");
    return hours + ":" + String(minute % 60).padStart(2, "0");
  }
  function updatePause(field: keyof DailyClockPause, input: HTMLInputElement): void {
    if (value.kind === "none" || !value.dailyPause) return;
    if (input.value === "") {
      input.value = formatMinute(value.dailyPause[field]);
      return;
    }
    emit({ ...value, dailyPause: { ...value.dailyPause, [field]: input.valueAsNumber / 60_000 } });
  }

  $: kind = value.kind;
  $: base = kind !== "none" ? value.baseMs : 0;
  $: delay = kind === "perMove" || kind === "total" ? value.delayMs : 0;
  $: inc = kind === "perMove" || kind === "total" ? value.incrementMs : 0;
  $: pause = value.kind === "none" ? undefined : value.dailyPause;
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
        on:change={(e) => updateDuration("baseMs", e.detail)}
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
      <TimeInput value={base} ariaLabel="tempo por jogada" on:change={(e) => updateDuration("baseMs", e.detail)} />
    </div>
    <div class="tck-row">
      <span>Atraso (livre, a cada jogada)</span>
      <TimeInput value={delay} allowZero ariaLabel="atraso" on:change={(e) => updateDuration("delayMs", e.detail)} />
    </div>
    <div class="tck-row">
      <span>Incremento (acumula a cada jogada)</span>
      <TimeInput value={inc} allowZero ariaLabel="incremento" on:change={(e) => updateDuration("incrementMs", e.detail)} />
    </div>
    <p class="tck-hint">
      A n-ésima jogada sai com tempo por jogada + (n−1)×incremento.
    </p>
  {/if}

  {#if kind === "total"}
    <div class="tck-row">
      <span>Tempo inicial por jogador (total da partida)</span>
      <TimeInput value={base} ariaLabel="tempo inicial por jogador" on:change={(e) => updateDuration("baseMs", e.detail)} />
    </div>
    <div class="tck-row">
      <span>Atraso (livre, a cada turno)</span>
      <TimeInput value={delay} allowZero ariaLabel="atraso" on:change={(e) => updateDuration("delayMs", e.detail)} />
    </div>
    <div class="tck-row">
      <span>Incremento (ao concluir cada jogada)</span>
      <TimeInput value={inc} allowZero ariaLabel="incremento" on:change={(e) => updateDuration("incrementMs", e.detail)} />
    </div>
  {/if}

  {#if kind !== "none"}
    <fieldset class="daily-pause">
      <legend>Pausa diária do relógio</legend>
      <label>
        <input type="checkbox" checked={!!pause} on:change={(e) => togglePause(e.currentTarget.checked)} />
        Ativar pausa diária
      </label>
      {#if pause}
        <div class="pause-hours">
          <label>
            Pausar às
            <input type="time" value={formatMinute(pause.startMinute)} on:change={(e) => updatePause("startMinute", e.currentTarget)} />
          </label>
          <label>
            Retomar às
            <input type="time" value={formatMinute(pause.endMinute)} on:change={(e) => updatePause("endMinute", e.currentTarget)} />
          </label>
        </div>
        <p class="tck-hint">Horário de Brasília (UTC−3). É possível jogar durante a pausa.</p>
        {#if pause.startMinute === pause.endMinute}
          <p class="tck-hint" role="alert">Escolha horários diferentes.</p>
        {/if}
      {/if}
    </fieldset>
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
  .daily-pause {
    display: grid;
    gap: 8px;
    margin: 0;
    min-width: 0;
    border: 1px solid var(--ui-subtle);
    border-radius: 6px;
  }
  .pause-hours {
    display: flex;
    flex-wrap: wrap;
    gap: 8px 16px;
  }
</style>
