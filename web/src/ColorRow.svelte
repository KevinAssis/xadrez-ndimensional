<script lang="ts">
  import { createEventDispatcher } from "svelte";
  import ColorPicker from "./ColorPicker.svelte";

  // Linha de cor colapsável (acordeão).
  // Fechada: rótulo + swatch visual + chevron — qualquer clique na linha
  // expande (NÃO abre seletor nativo: o swatch não tem <input>).
  // Aberta: expande em place o picker completo (hex, sliders RGB, paleta).
  // `clearable` mostra um ✕ na linha (dispatcha "clear").
  // NOTE: legacy mode de propósito (export let, sem runes) — ver AGENTS.md.
  export let label: string;
  export let value: string;
  export let open: boolean = false;
  export let disabled: boolean = false;
  export let clearable: boolean = false;

  const dispatch =
    createEventDispatcher<{ toggle: void; change: string; clear: void }>();
</script>

<div class="crow {open ? 'open' : ''}">
  <button
    type="button"
    class="crow-head"
    on:click={() => dispatch("toggle")}
    disabled={disabled}
    aria-expanded={open}
  >
    <span class="crow-label">{label}</span>
    {#if clearable}
      <span
        class="crow-clear"
        title="Usar cor padrão"
        aria-label={`Usar cor padrão para ${label}`}
        on:click|stopPropagation
        on:click={() => dispatch("clear")}
      >
        ✕
      </span>
    {/if}
    <span class="crow-swatch" style="background: {value}" aria-hidden="true"></span>
    <span class="crow-chev" aria-hidden="true">{open ? "▾" : "▸"}</span>
  </button>
  {#if open}
    <div class="crow-body">
      <ColorPicker
        value={value}
        disabled={disabled}
        ariaLabel={`${label} — detalhado`}
        on:change={(e) => dispatch("change", e.detail)}
      />
    </div>
  {/if}
</div>

<style>
  .crow {
    display: flex;
    flex-direction: column;
    gap: 4px;
    padding: 2px 0;
  }
  .crow-head {
    display: flex;
    align-items: center;
    gap: 10px;
    width: 100%;
    padding: 4px 0;
    border: none;
    border-radius: 6px;
    background: transparent;
    cursor: pointer;
    font-size: 0.82rem;
    font-weight: 600;
    color: var(--ui-text, #111827);
    text-align: left;
  }
  .crow-head:hover .crow-label {
    color: var(--ui-primary, #2563eb);
  }
  .crow-head:disabled {
    cursor: not-allowed;
    opacity: 0.6;
  }
  .crow-label {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .crow-clear {
    flex: 0 0 auto;
    font-size: 0.68rem;
    line-height: 1;
    padding: 2px 5px;
    border-radius: 4px;
    background: var(--ui-subtle, #f3f4f6);
    color: var(--ui-muted, #6b7280);
  }
  .crow-clear:hover {
    color: var(--ui-danger, #dc2626);
  }
  .crow-swatch {
    flex: 0 0 auto;
    width: 44px;
    height: 26px;
    border-radius: 6px;
    border: 1px solid var(--ui-secondary, #e5e7eb);
  }
  .crow-chev {
    flex: 0 0 auto;
    font-size: 0.7rem;
    color: var(--ui-muted, #6b7280);
    width: 10px;
    text-align: center;
  }
  .crow.open .crow-chev {
    color: var(--ui-primary, #2563eb);
  }
  .crow-body {
    display: flex;
    flex-direction: column;
    gap: 6px;
    padding: 8px;
    border: 1px solid var(--ui-secondary, #e5e7eb);
    border-radius: 8px;
    background: var(--ui-subtle, #f3f4f6);
  }
</style>
