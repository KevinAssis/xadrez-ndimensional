<script lang="ts">
  import { createEventDispatcher } from "svelte";

  export let value: string; // hex #rrggbb
  export let disabled: boolean = false;
  export let ariaLabel: string = "Escolher cor";

  const dispatch = createEventDispatcher<{ change: string }>();

  let hexInput: HTMLInputElement | null = null;
  let rgbR = 0;
  let rgbG = 0;
  let rgbB = 0;

  // Sincroniza o estado RGB quando `value` muda por fora (ex.: reset do tema).
  $: {
    const [r, g, b] = parseHex(value);
    rgbR = r;
    rgbG = g;
    rgbB = b;
  }

  function parseHex(v: string | null | undefined): [number, number, number] {
    let s = (v ?? "").trim().replace(/^#/, "");
    if (s.length === 3) s = s.split("").map(c => c + c).join("");
    if (s.length < 6) return [0, 0, 0];
    s = s.slice(0, 6);
    return [
      parseInt(s.slice(0, 2), 16),
      parseInt(s.slice(2, 4), 16),
      parseInt(s.slice(4, 6), 16),
    ];
  }

  function toHex(r: number, g: number, b: number): string {
    return (
      "#" +
      [r, g, b]
        .map(c => Math.min(255, Math.max(0, c)).toString(16).padStart(2, "0"))
        .join("")
    );
  }

  const PALETTE: string[] = [
    "#e11d48", "#f59e0b", "#16a34a", "#2563eb", "#7c3aed",
    "#dc2626", "#0984e3", "#00b894", "#d63031", "#6c5ce7",
    "#f8f9fa", "#2d3748",
  ];

  function emit(v: string): void {
    if (disabled) return;
    const [r, g, b] = parseHex(v);
    rgbR = r;
    rgbG = g;
    rgbB = b;
    dispatch("change", toHex(r, g, b));
  }

  function onHexKeydown(e: KeyboardEvent): void {
    if (e.key === "Enter" && hexInput) emit(hexInput.value);
  }

  function onHexBlur(): void {
    if (hexInput && hexInput.value !== value) emit(hexInput.value);
  }

  function onPalette(c: string): void {
    emit(c);
  }
</script>

<div class="cp" role="group" aria-label={ariaLabel}>
  <div class="cp-swatch" aria-hidden="true">
    <span class="cp-current" style="background: {value}"></span>
  </div>
  <input
      type="text"
      class="cp-hex"
      value={value}
      maxlength="7"
      spellcheck="false"
      autocomplete="off"
      on:keydown={onHexKeydown}
      on:blur={onHexBlur}
      disabled={disabled}
      aria-label={`${ariaLabel} em hexadecimal`}
      bind:this={hexInput}
    />
    <div class="cp-sliders">
      <label class="cp-channel">
        <span class="cp-chan-label">R</span>
        <input
          type="range"
          min="0"
          max="255"
          step="1"
          value={rgbR}
          on:input={(e) => {
            rgbR = Number((e.target as HTMLInputElement).value);
            dispatch("change", toHex(rgbR, rgbG, rgbB));
          }}
          disabled={disabled}
          aria-label={`${ariaLabel} — canal R (${rgbR})`}
        />
      </label>
      <label class="cp-channel">
        <span class="cp-chan-label">G</span>
        <input
          type="range"
          min="0"
          max="255"
          step="1"
          value={rgbG}
          on:input={(e) => {
            rgbG = Number((e.target as HTMLInputElement).value);
            dispatch("change", toHex(rgbR, rgbG, rgbB));
          }}
          disabled={disabled}
          aria-label={`${ariaLabel} — canal G (${rgbG})`}
        />
      </label>
      <label class="cp-channel">
        <span class="cp-chan-label">B</span>
        <input
          type="range"
          min="0"
          max="255"
          step="1"
          value={rgbB}
          on:input={(e) => {
            rgbB = Number((e.target as HTMLInputElement).value);
            dispatch("change", toHex(rgbR, rgbG, rgbB));
          }}
          disabled={disabled}
          aria-label={`${ariaLabel} — canal B (${rgbB})`}
        />
      </label>
    </div>
    <div class="cp-palette">
      {#each PALETTE as c (c)}
        <button
          type="button"
          class="cp-swatch-small"
          style="background: {c}"
          on:click={() => onPalette(c)}
          disabled={disabled}
          aria-label={`${ariaLabel} — usar ${c}`}
        ></button>
      {/each}
    </div>
</div>

<style>
  .cp {
    display: flex;
    gap: 10px;
    flex-wrap: wrap;
    align-items: center;
  }
  .cp-swatch {
    position: relative;
    display: flex;
    align-items: center;
    width: 44px;
    height: 30px;
  }
  .cp-current {
    position: absolute;
    inset: 0;
    border-radius: 6px;
    border: 1px solid var(--ui-secondary, #e5e7eb);
    pointer-events: none;
    z-index: 1;
  }
  .cp-hex {
    width: 92px;
    padding: 5px 8px;
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    font-size: 0.9rem;
    text-transform: lowercase;
    border: 1px solid var(--ui-secondary, #e5e7eb);
    border-radius: 6px;
    background: var(--ui-card, #fff);
    color: var(--ui-text, #111827);
  }
  .cp-hex:focus {
    outline: 2px solid var(--ui-primary, #2563eb);
    outline-offset: -1px;
  }
  .cp-sliders {
    display: flex;
    gap: 8px;
    align-items: center;
  }
  .cp-channel {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 2px;
  }
  .cp-chan-label {
    font-size: 0.72rem;
    font-weight: 700;
    color: var(--ui-muted, #6b7280);
    line-height: 1;
  }
  .cp-channel input[type="range"] {
    width: 76px;
    accent-color: var(--ui-primary, #2563eb);
  }
  .cp-channel input[type="range"]:disabled {
    opacity: 0.6;
  }
  .cp-palette {
    display: flex;
    gap: 4px;
    flex-wrap: wrap;
    max-width: 160px;
  }
  .cp-swatch-small {
    width: 22px;
    height: 22px;
    border: 1px solid var(--ui-secondary, #e5e7eb);
    border-radius: 4px;
    cursor: pointer;
    padding: 0;
  }
  .cp-swatch-small:hover:not(:disabled) {
    transform: scale(1.12);
  }
  .cp-swatch-small:focus-visible {
    outline: 2px solid var(--ui-primary, #2563eb);
    outline-offset: 1px;
  }
  .cp-swatch-small:disabled {
    cursor: not-allowed;
    opacity: 0.6;
  }
</style>
