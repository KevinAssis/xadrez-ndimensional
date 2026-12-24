<script lang="ts">
  import {
    BOT_LEVELS, hasDeepSearch, reserveBotThinkMs, type BotLevel, type BotStyle,
    type ReserveBotConfig, type StrategistNodeLimit,
  } from "@core/bots";
  import BotSettings from "./BotSettings.svelte";

  export let config: ReserveBotConfig | null | undefined;
  export let save: (config: ReserveBotConfig | null) => void;
  export let busy = false;
  export let championship = false;
  export let stockfishAvailable = false;

  let level: BotLevel | "" = "";
  let style: BotStyle = "equilibrado";
  let seconds: number | undefined;
  let nodeLimit: StrategistNodeLimit | null = null;
  let lastSaved = "";

  $: sync(config);

  function sync(value: ReserveBotConfig | null | undefined): void {
    const key = JSON.stringify(value ?? null);
    if (key === lastSaved) return;
    lastSaved = key;
    level = value?.level ?? "";
    style = value?.style ?? "equilibrado";
    seconds = value ? reserveBotThinkMs(value) / 1000 : undefined;
    nodeLimit = value?.maxNodes ?? null;
  }

  function changeLevel(value: string): void {
    level = value as BotLevel | "";
    if (level) seconds = reserveBotThinkMs({ level }) / 1000;
    style = "equilibrado";
    nodeLimit = null;
  }

  function submit(): void {
    if (!level) return save(null);
    if (seconds === undefined) return;
    save({
      level,
      thinkMs: Math.round(seconds * 1000),
      ...(hasDeepSearch(level) ? { style, maxNodes: nodeLimit ?? undefined } : {}),
    });
  }
</script>

<form on:submit|preventDefault={submit}>
  <fieldset disabled={busy}>
    <legend>Bot reserva {championship ? "do campeonato" : "da partida"}</legend>
    <label>
      Nível do bot reserva
      <select value={level} on:change={event => changeLevel(event.currentTarget.value)}>
        <option value="">Sem bot reserva</option>
        {#each Object.entries(BOT_LEVELS) as [id, profile]}
          {#if id !== "stockfish" || stockfishAvailable || level === "stockfish"}
            <option value={id} disabled={id === "stockfish" && !stockfishAvailable}>{profile.label}</option>
          {/if}
        {/each}
      </select>
    </label>
    {#if level}
      <BotSettings {level} stylesEnabled={true} bind:style bind:seconds bind:nodeLimit />
    {/if}
    <button class="tiny secondary" disabled={level === "stockfish" && !stockfishAvailable}>Salvar bot reserva</button>
  </fieldset>
</form>

<style>
  form { margin-block: 10px; }
  fieldset { display: flex; flex-wrap: wrap; align-items: end; gap: 8px 16px; }
  legend { font-weight: 600; }
  label { display: grid; gap: 3px; }
</style>
