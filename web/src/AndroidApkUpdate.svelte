<script lang="ts">
  import { onMount } from "svelte";
  import { installApk, legacyApkLink, watchApkUpdate } from "./android-apk";

  let version = "";
  let showLink = false;
  onMount(() => watchApkUpdate(value => { version = value; }));
</script>

{#if version}
  <div class="apk-update" aria-live="polite">
    <span>App Android {version} disponível</span>
    {#if legacyApkLink}
      <button type="button" onclick={() => { showLink = !showLink; }} aria-expanded={showLink}>Obter APK</button>
      {#if showLink}
        <label>Copie o endereço e abra no navegador para baixar e instalar.
          <input readonly value={legacyApkLink} onclick={event => event.currentTarget.select()} />
        </label>
      {/if}
    {:else}
      <button type="button" onclick={installApk}>Baixar e instalar</button>
    {/if}
  </div>
{/if}

<style>
  .apk-update {
    display: flex;
    align-items: center;
    justify-content: center;
    flex-wrap: wrap;
    gap: .5rem;
    padding: .4rem .6rem;
  }
  label { flex-basis: 100%; text-align: center; }
  input { display: block; margin: .25rem auto; width: min(100%, 30rem); }
</style>
