<script lang="ts">
  import { isBotBudget, type BotLevel, type StrategistNodeLimit } from "@core/bots";
  import BotSettings from "./BotSettings.svelte";

  export let level: BotLevel;
  export let name: string;
  export let thinkMs: number;
  export let maxNodes: StrategistNodeLimit | null;
  export let save: (ms: number, nodeLimit: StrategistNodeLimit | null) => Promise<void>;

  let seconds: number | undefined;
  let nodeLimit: StrategistNodeLimit | null;
  let saving = false;
  $: seconds = thinkMs / 1000;
  $: nodeLimit = maxNodes;
  $: ms = Math.round(Number(seconds) * 1000);
  $: valid = isBotBudget(ms);

  async function submit() {
    if (!valid || saving) return;
    saving = true;
    try { await save(ms, nodeLimit); }
    finally { saving = false; }
  }
</script>

<form on:submit|preventDefault={submit}>
  <BotSettings {level} {name} bind:seconds bind:nodeLimit />
  <button type="submit" class="secondary" disabled={!valid || saving || (ms === thinkMs && nodeLimit === maxNodes)}>
    Salvar configuração
  </button>
</form>

<style>
  form { display: flex; align-items: end; flex-wrap: wrap; gap: 6px; margin-block: 6px; }
</style>
