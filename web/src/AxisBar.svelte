<script lang="ts">
  type Props = {
    orientation: "vertical" | "horizontal";
    label: string;
    min: number;
    max: number;
    value: number;
    onChange: (v: number) => void;
  };
  let { orientation, label, min, max, value, onChange }: Props = $props();

  function step(delta: number): void {
    const nv = Math.max(min, Math.min(max, value + delta));
    if (nv !== value) onChange(nv);
  }
</script>

<div class="axis-bar {orientation}">
  <span class="axis-label">{label}</span>
  <div class="axis-buttons {orientation}">
    <button
      class="axis-step"
      on:click={() => step(-1)}
      disabled={value === min}
      aria-label={"Diminuir " + label}
    >
      {orientation === "vertical" ? "↑" : "←"}
    </button>
    <button
      class="axis-step"
      on:click={() => step(1)}
      disabled={value === max}
      aria-label={"Aumentar " + label}
    >
      {orientation === "vertical" ? "↓" : "→"}
    </button>
  </div>
  <output class="axis-value" aria-hidden="true">{value}</output>
</div>

<style>
  .axis-bar {
    display: flex;
    box-sizing: border-box;
    gap: 8px;
    user-select: none;
    background: var(--ui-secondary);
    border-radius: 10px;
    color: var(--ui-muted);
  }
  .axis-bar.horizontal {
    align-items: center;
    width: 100%;
    height: 48px;
    padding: 7px 10px;
  }
  .axis-bar.vertical {
    flex-direction: column;
    align-items: stretch;
    justify-content: center;
    width: 48px;
    padding: 10px 4px;
  }
  .axis-label {
    flex: 0 0 auto;
    display: flex;
    align-items: center;
    justify-content: center;
    font-weight: 800;
    font-size: 1rem;
    letter-spacing: 1px;
    line-height: 1;
  }
  .axis-bar.vertical .axis-label {
    writing-mode: vertical-rl;
  }
  .axis-buttons {
    display: flex;
    gap: 4px;
    flex: 1;
    min-width: 0;
  }
  .axis-buttons.horizontal {
    align-items: stretch;
    height: 100%;
  }
  .axis-buttons.vertical {
    flex-direction: column;
    width: 100%;
    justify-content: center;
  }
  .axis-step {
    display: flex;
    align-items: center;
    justify-content: center;
    flex: 1;
    padding: 0;
    font-size: 1.2rem;
    line-height: 1;
    border-radius: 6px;
    border: 1px solid var(--ui-secondary);
    background: var(--ui-card);
    color: var(--ui-text);
    cursor: pointer;
  }
  .axis-step:hover:not(:disabled) {
    background: var(--ui-subtle);
  }
  /* Desativado = SEM caixa (fundo/borda transparentes) + seta cinza
     (ui-muted). Sinal binário claro no botão esticado: caixa branca +
     seta escura = há fatias nessa direção; só seta cinza = extremo. */
  .axis-step:disabled {
    background: transparent;
    border-color: transparent;
    color: var(--ui-muted);
    cursor: default;
  }
  /* :active/:focus sem background (o cinza do press do Chromium
     confundia com o estado desativado) — só o outline fino de foco. */
  .axis-step:focus,
  .axis-step:focus-visible {
    outline: 2px solid var(--ui-primary, #2563eb);
    outline-offset: -2px;
  }
  .axis-value {
    flex: 0 0 auto;
    display: flex;
    align-items: center;
    justify-content: center;
    font-variant-numeric: tabular-nums;
    font-weight: 700;
    font-size: 0.95rem;
  }
</style>
