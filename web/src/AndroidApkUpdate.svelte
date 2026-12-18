<script lang="ts">
  import { flushSync, onMount } from "svelte";
  import { installApk, legacyApkLink, watchApkUpdate } from "./android-apk";

  let version = "";
  let copied: boolean | null = null;
  let linkInput: HTMLInputElement | undefined;
  onMount(() => watchApkUpdate(value => { version = value; }));

  function copyLink() {
    flushSync(() => { copied = false; });
    linkInput?.focus();
    linkInput?.select();
    try {
      copied = document.execCommand("copy");
    } catch {
      // A seleção continua disponível se a WebView bloquear a cópia.
    }
  }
</script>

{#if version}
  <div class="apk-update" aria-live="polite">
    <span>App Android {version} disponível</span>
    {#if legacyApkLink}
      <button type="button" onclick={copyLink}>Copiar link do APK</button>
      {#if copied !== null}
        <label>{copied ? "Link copiado. Cole no navegador para baixar." : "Copie o link selecionado e abra no navegador."}
          <input bind:this={linkInput} readonly value={legacyApkLink} onclick={event => event.currentTarget.select()} />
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
