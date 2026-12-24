<script lang="ts">
  import { BOT_STYLES, type BotStyle, hasDeepSearch, MAX_BOT_MS, STRATEGIST_NODE_LIMITS, type BotLevel, type NativeBotLevel, type StrategistNodeLimit } from "@core/bots";
  import BotRatings from "./BotRatings.svelte";

  export let style: BotStyle;
  export let stylesEnabled: boolean;
  export let level: BotLevel;
  export let name = "";
  export let seconds: number | undefined;
  export let nodeLimit: StrategistNodeLimit | null;

  const description: Record<NativeBotLevel, string> = {
    aleatorio: "Escolhe um lance legal ao acaso.",
    capturador: "Prioriza ganhos imediatos de material e pontos.",
    tatico: "Considera a resposta do próximo jogador.",
    estrategista: "Calcula sequências de trocas e procura caminhos até o mate.",
    mestre: "Também avalia ameaças, defesa, controle do centro e avanço dos peões.",
  };
</script>

{#if hasDeepSearch(level) && stylesEnabled}
  <label>
    Estilo
    <select bind:value={style}>
      {#each Object.entries(BOT_STYLES) as [id, profile]}
        <option value={id}>{profile.label}</option>
      {/each}
    </select>
  </label>
{/if}
<label>
  {name ? name + " · tempo máximo (s)" : "Tempo máximo (s)"}
  <input type="number" min="0.1" max={MAX_BOT_MS / 1000} step="0.05" required bind:value={seconds} />
</label>
{#if hasDeepSearch(level)}
  <label>
    Limite de busca
    <select bind:value={nodeLimit}>
      <option value={null}>Máxima dentro do tempo</option>
      {#each STRATEGIST_NODE_LIMITS as limit}
        <option value={limit}>{limit.toLocaleString("pt-BR")} nós</option>
      {/each}
    </select>
  </label>
{/if}
{#if level === "stockfish"}
  <small>Stockfish 18 Lite · <a href="/stockfish/SOURCE.txt" target="_blank" rel="noopener">Licença e código-fonte</a></small>
{:else}
<small>
  {description[level]}
  {#if !hasDeepSearch(level)}Pode jogar antes do limite.{/if}
  {#if hasDeepSearch(level) && stylesEnabled}
    {BOT_STYLES[style].description}
  {/if}
  {#if stylesEnabled && style === "equilibrado" && level === "mestre" && nodeLimit === 120}
    No xadrez clássico, também avalia a mobilidade das peças e a proteção dos peões no meio-jogo.
  {/if}
</small>
{/if}
<BotRatings {level} />

<style>
  label { display: grid; gap: 3px; }
  input { width: 6rem; }
  small { display: block; flex-basis: 100%; color: var(--ui-muted); }
</style>
