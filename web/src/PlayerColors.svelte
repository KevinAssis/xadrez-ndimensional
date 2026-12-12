<script lang="ts">
  import ColorPicker from "./ColorPicker.svelte";
  import { playerColor } from "./theme.js";

  /** Slot com nome para o editor de cores (na ordem de turnos). */
  type Slot = {
    id: number;
    name: string;
  };

  export let gameId: string;
  export let slots: Slot[] = [];
  /** Rascunho local: índice = slot; valor null = padrão (aleatória por jogo). */
  export let draft: (string | null)[] = [];
  export let loading: boolean = false;
  export let anyDirty: boolean = false;
  export let onChange: (pid: number, value: string) => void = () => {};
  export let onClear: (pid: number) => void = () => {};
  export let onSave: () => void = () => {};
</script>

<div class="colors-panel">
  <div class="colors-head">
    <h3>Cores dos jogadores</h3>
    <p class="colors-hint">
      Qualquer jogador pode trocar as cores deste jogo — vale em pre e em ativo.
      “✕” volta para a cor aleatória por jogo.
    </p>
  </div>
  <div class="colors-rows">
    {#each slots as s (s.id)}
      <div class="color-row">
        <span
          class="slot-swatch"
          style="background:{playerColor(gameId, s.id, draft)}"
        ></span>
        <span class="color-name">{s.name}</span>
        <ColorPicker
          value={playerColor(gameId, s.id, draft)}
          ariaLabel={`Cor de ${s.name}`}
          on:change={(e) => onChange(s.id, e.detail)}
        />
        <button
          class="tiny secondary"
          title="Usar cor padrão (aleatória por jogo)"
          aria-label={`Restaurar cor padrão de ${s.name}`}
          disabled={draft[s.id] === null || draft[s.id] === undefined}
          on:click={() => onClear(s.id)}
        >✕</button>
      </div>
    {/each}
  </div>
  <div class="btns">
    <button on:click={onSave} disabled={loading || !anyDirty}>Salvar cores</button>
  </div>
</div>

<style>
  .colors-panel {
    background: var(--ui-card);
    border-radius: 10px;
    padding: 14px;
    margin-bottom: 16px;
    box-shadow: 0 1px 3px rgba(0, 0, 0, 0.1);
  }
  .colors-head h3 {
    margin: 0 0 2px;
    font-size: 1rem;
  }
  .colors-hint {
    margin: 0 0 10px;
    font-size: 0.85rem;
    color: var(--ui-muted);
  }
  .colors-rows {
    display: grid;
    gap: 8px;
  }
  .color-row {
    display: flex;
    align-items: center;
    gap: 8px;
    flex-wrap: wrap;
  }
  .color-name {
    font-weight: 600;
    min-width: 64px;
  }
  .btns {
    display: flex;
    gap: 10px;
    margin-top: 10px;
  }
  .btns button {
    flex: 1;
  }
  .slot-swatch {
    display: inline-block;
    width: 14px;
    height: 14px;
    border-radius: 4px;
    flex-shrink: 0;
  }
  .tiny {
    padding: 6px 10px;
    font-size: 0.85rem;
  }
  .tiny.secondary {
    background: var(--ui-card);
    color: var(--ui-text);
    border: 1px solid var(--ui-muted);
    border-radius: 6px;
    cursor: pointer;
  }
  .tiny.secondary:hover {
    background: var(--ui-subtle);
  }
</style>
