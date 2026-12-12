<script lang="ts">
  import { MAX_STRATEGIST_MS, STRATEGIST_NODE_LIMITS, type StrategistNodeLimit } from "@core/bots";
  import calibration from "./strategist-elo.json";

  export let name = "";
  export let seconds: number | undefined;
  export let nodeLimit: StrategistNodeLimit | null;

  const ratings: Partial<Record<StrategistNodeLimit, { elo: number; low: number; high: number; games: number }>> = calibration;
  $: rating = nodeLimit === null ? undefined : ratings[nodeLimit];
</script>

<label>
  {name ? name + " · tempo máximo (s)" : "Tempo máximo (s)"}
  <input type="number" min="1" max={MAX_STRATEGIST_MS / 1000} step="1" required bind:value={seconds} />
</label>
<label>
  Força do Estrategista
  <select bind:value={nodeLimit}>
    <option value={null}>Máxima dentro do tempo</option>
    {#each STRATEGIST_NODE_LIMITS as limit}
      {#if ratings[limit]}
        {@const target = ratings[limit]}
        <option value={limit}>Alvo de ~{Math.round(target.elo / 100) * 100} Elo</option>
      {/if}
    {/each}
  </select>
</label>
<small>
  Elo local, só para tabuleiros e regras tradicionais. O tempo e a velocidade do dispositivo afetam a força.
  {#if rating}Faixa estimada de 90% de {rating.low} a {rating.high}, em {rating.games} partidas.{/if}
</small>

<style>
  label { display: grid; gap: 3px; }
  input { width: 6rem; }
  small { display: block; flex-basis: 100%; color: var(--ui-muted); }
</style>
