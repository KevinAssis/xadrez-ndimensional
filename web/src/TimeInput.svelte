<script lang="ts">
  import { createEventDispatcher } from "svelte";
  // Input prático de duração: número inteiro + unidade (s/min/h/d) + presets.
  // Props: value (ms), allowZero, ariaLabel. Emite `change` com ms (inteiro).
  export let value = 0;
  export let allowZero = false;
  export let ariaLabel = "tempo";
  const dispatch = createEventDispatcher();

  const UNITS = [
    { id: "s", ms: 1000 },
    { id: "min", ms: 60_000 },
    { id: "h", ms: 3_600_000 },
    { id: "d", ms: 86_400_000 },
  ];
  const PRESETS = [
    { label: "5s", ms: 5_000 },
    { label: "15s", ms: 15_000 },
    { label: "30s", ms: 30_000 },
    { label: "1min", ms: 60_000 },
    { label: "5min", ms: 300_000 },
    { label: "15min", ms: 900_000 },
    { label: "30min", ms: 1_800_000 },
    { label: "1h", ms: 3_600_000 },
    { label: "3h", ms: 10_800_000 },
    { label: "1d", ms: 86_400_000 },
    { label: "7d", ms: 604_800_000 },
  ];

  // Unidade inicial: a maior que divide o valor (60000 → "min", 86400000 → "d").
  function pickUnit(ms: number): string {
    for (const u of [...UNITS].reverse()) {
      if (ms >= u.ms && ms % u.ms === 0) return u.id;
    }
    return "s";
  }
  let unit = pickUnit(Math.max(0, value));
  let lastEmitted = value;
  let amountStr = String(Math.round(Math.max(0, value) / unitMs()));

  function unitMs(): number {
    return UNITS.find((u) => u.id === unit)?.ms ?? 1000;
  }
  function syncFromValue(): void {
    amountStr = String(Math.round(Math.max(0, lastEmitted) / unitMs()));
  }
  function emit(ms: number): void {
    if (ms === lastEmitted) return;
    lastEmitted = ms;
    dispatch("change", ms);
  }
  function updateAmount(input: HTMLInputElement): void {
    amountStr = input.value;
    const amount = input.valueAsNumber;
    const ms = amount * unitMs();
    if (Number.isInteger(amount) && amount >= (allowZero ? 0 : 1) && ms <= 604_800_000) {
      emit(ms);
    }
  }
  function commit(): void {
    const u = unitMs();
    let n = Math.round(Number(amountStr) || 0);
    if (n < (allowZero ? 0 : 1)) n = allowZero ? 0 : 1;
    const maxN = Math.floor(604_800_000 / u); // 7 dias
    if (n > maxN) n = maxN;
    amountStr = String(n);
    emit(n * u);
  }
  function applyPreset(ms: number): void {
    if (ms % unitMs() !== 0) unit = pickUnit(ms);
    amountStr = String(Math.round(ms / unitMs()));
    emit(ms);
  }

  // Re-sincroniza quando o valor vem de fora (ex.: salvar template, reset).
  $: if (value !== lastEmitted) {
    lastEmitted = value;
    if (value % unitMs() !== 0) unit = pickUnit(value);
    syncFromValue();
  }
</script>

<div class="time-input">
  <div class="ti-main">
    <input
      type="number"
      min="{allowZero ? 0 : 1}"
      step="1"
      value={amountStr}
      on:input={(e) => updateAmount(e.currentTarget)}
      on:change={commit}
      on:keydown={(e) => {
        if (e.key === "Enter") {
          commit();
          (e.target as HTMLInputElement).blur();
        }
      }}
      aria-label={ariaLabel}
    />
    <select
      class="ti-unit"
      value={unit}
      on:change={(e) => {
        unit = (e.target as HTMLSelectElement).value;
        syncFromValue();
      }}
      aria-label="unidade de tempo"
    >
      <option value="s">s</option>
      <option value="min">min</option>
      <option value="h">h</option>
      <option value="d">d</option>
    </select>
  </div>
  <div class="ti-presets">
    {#each PRESETS as p (p.ms)}
      <button
        type="button"
        class="ti-preset {lastEmitted === p.ms ? "on" : ""}"
        on:click={() => applyPreset(p.ms)}
      >
        {p.label}
      </button>
    {/each}
  </div>
</div>

<style>
  .time-input {
    display: flex;
    flex-direction: column;
    gap: 6px;
  }
  .ti-main {
    display: flex;
    gap: 6px;
  }
  .ti-main input {
    width: 90px;
    padding: 6px 8px;
    border: 1px solid var(--ui-subtle);
    border-radius: 6px;
    background: var(--ui-bg);
    color: var(--ui-text);
  }
  .ti-unit {
    padding: 6px 8px;
    border: 1px solid var(--ui-subtle);
    border-radius: 6px;
    background: var(--ui-bg);
    color: var(--ui-text);
  }
  .ti-presets {
    display: flex;
    flex-wrap: wrap;
    gap: 4px;
  }
  .ti-preset {
    padding: 2px 8px;
    font-size: 12px;
    border: 1px solid var(--ui-subtle);
    border-radius: 999px;
    background: var(--ui-bg);
    color: var(--ui-muted);
    cursor: pointer;
  }
  .ti-preset:hover {
    color: var(--ui-text);
    border-color: var(--ui-primary);
  }
  .ti-preset.on {
    background: var(--ui-primary);
    border-color: var(--ui-primary);
    color: var(--ui-bg);
  }
</style>
