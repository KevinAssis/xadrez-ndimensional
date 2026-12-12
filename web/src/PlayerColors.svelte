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
  export let outlines: (string | null)[] = [];
  export let loading: boolean = false;
  export let anyDirty: boolean = false;
  export let onChange: (pid: number, value: string | null) => void = () => {};
  export let onOutline: (pid: number, value: string | null) => void = () => {};
  export let onSave: () => void = () => {};
</script>

<div class="colors-panel">
  <div class="colors-head">
    <h3>Cores dos jogadores</h3>
    <p class="colors-hint">
      Configure a cor da peça e da silhueta de cada jogador nesta partida.
    </p>
  </div>
  <fieldset class="colors-rows" disabled={loading} aria-label="Cores dos jogadores">
    {#each slots as s (s.id)}
      <div class="player-colors">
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
            on:click={() => onChange(s.id, null)}
          >✕</button>
        </div>
        <div class="color-row">
          <label>
            Silhueta
            <select
              aria-label={"Silhueta de " + s.name}
              value={outlines[s.id] == null ? "black" : outlines[s.id] === "fill" ? "fill" : "custom"}
              on:change={(e) => {
                const mode = e.currentTarget.value;
                onOutline(s.id, mode === "black" ? null : mode === "fill" ? "fill" : "#444444");
              }}
            >
              <option value="black">Preta</option>
              <option value="custom">Outra cor</option>
              <option value="fill">Mesma cor da peça</option>
            </select>
          </label>
          {#if outlines[s.id] != null && outlines[s.id] !== "fill"}
            <ColorPicker
              value={outlines[s.id] ?? "#444444"}
              ariaLabel={"Cor da silhueta de " + s.name}
              on:change={(e) => onOutline(s.id, e.detail)}
            />
          {/if}
        </div>
      </div>
    {/each}
  </fieldset>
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
    gap: 12px;
    margin: 0;
    padding: 0;
    border: 0;
    min-width: 0;
  }
  .player-colors {
    display: grid;
    gap: 6px;
  }
  .color-row label {
    display: flex;
    align-items: center;
    gap: 8px;
    flex-wrap: wrap;
  }
  .color-row select {
    font: inherit;
    color: var(--ui-text);
    background: var(--ui-card);
    border: 1px solid var(--ui-muted);
    border-radius: 6px;
    padding: 4px;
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
