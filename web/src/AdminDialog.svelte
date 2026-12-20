<script lang="ts">
  import { onMount } from "svelte";

  type Account = { id: string; name: string; isAdmin: boolean; isRootAdmin: boolean };
  type Retention = { unstartedHours: number | null; finishedHours: number | null };

  export let userId: string;
  export let loadAccounts: () => Promise<Account[]>;
  export let loadRetention: () => Promise<Retention>;
  export let mergeAccounts: (fromId: string, toId: string) => Promise<void>;
  export let changeRole: (id: string, isAdmin: boolean) => Promise<void>;
  export let saveRetention: (retention: Retention) => Promise<{ deleted: number }>;
  export let onClose: () => void;

  let dialog: HTMLDialogElement;
  let accounts: Account[] = [];
  let accountId = "";
  let sourceId = "";
  let survivorId = "";
  let unstartedHours: number | undefined;
  let finishedHours: number | undefined;
  let retention: Retention | null = null;
  let busy = false;
  let error = "";
  let message = "";

  $: account = accounts.find((item) => item.id === accountId);
  $: source = accounts.find((item) => item.id === sourceId && !item.isRootAdmin);
  $: survivor = accounts.find((item) => item.id === survivorId && item.id !== sourceId);
  $: draft = { unstartedHours: unstartedHours ?? null, finishedHours: finishedHours ?? null };
  $: retentionDirty = retention !== null &&
    (draft.unstartedHours !== retention.unstartedHours || draft.finishedHours !== retention.finishedHours);

  async function run(action: () => Promise<void>): Promise<void> {
    if (busy) return;
    busy = true;
    error = "";
    message = "";
    try {
      await action();
    } catch (err) {
      error = err instanceof Error ? err.message : "Não foi possível concluir a ação.";
    } finally {
      busy = false;
    }
  }

  async function load(): Promise<void> {
    await run(async () => {
      [accounts, retention] = await Promise.all([loadAccounts(), loadRetention()]);
      unstartedHours = retention.unstartedHours ?? undefined;
      finishedHours = retention.finishedHours ?? undefined;
    });
  }

  onMount(() => {
    dialog.showModal();
    void load();
  });

  function submitRole(): void {
    const target = account;
    if (!target || target.isRootAdmin || busy) return;
    const grant = !target.isAdmin;
    const question = grant ? `Tornar ${target.name} administrador?`
      : target.id === userId ? "Remover sua própria permissão de administrador?"
      : `Remover a permissão de administrador de ${target.name}?`;
    if (!confirm(question)) return;
    void run(async () => {
      await changeRole(target.id, grant);
      accounts = accounts.map((item) => item.id === target.id ? { ...item, isAdmin: grant } : item);
      message = grant ? "Permissão concedida." : "Permissão removida.";
    });
  }

  function submitMerge(): void {
    if (!source || !survivor || busy) return;
    const from = source;
    const to = survivor;
    if (!confirm(`Excluir definitivamente a conta de ${from.name} e transferir seus dados para ${to.name}? A sessão de ${from.name} será encerrada.`)) return;
    void run(async () => {
      await mergeAccounts(from.id, to.id);
      accounts = accounts.filter(item => item.id !== from.id);
      if (accountId === from.id) accountId = "";
      sourceId = "";
      survivorId = "";
      message = `A conta de ${from.name} foi mesclada em ${to.name}.`;
    });
  }

  function submitRetention(): void {
    if (!retention || !retentionDirty || busy) return;
    const next = draft;
    const shortens = (current: number | null, updated: number | null) =>
      updated !== null && (current === null || updated < current);
    if ((shortens(retention.unstartedHours, next.unstartedHours) ||
        shortens(retention.finishedHours, next.finishedHours)) &&
        !confirm("Jogos que já passaram do novo prazo serão excluídos ao salvar. Aplicar os prazos?")) return;
    void run(async () => {
      const { deleted } = await saveRetention(next);
      retention = next;
      message = deleted === 0 ? "Prazos salvos."
        : deleted === 1 ? "Prazos salvos. Um jogo foi excluído." : `Prazos salvos. ${deleted} jogos foram excluídos.`;
    });
  }
</script>

<dialog bind:this={dialog} aria-labelledby="admin-title" on:close={onClose}>
  <header>
    <h2 id="admin-title">Administração</h2>
    <button type="button" on:click={() => dialog.close()}>Fechar</button>
  </header>
  {#if retention}
    <form on:submit|preventDefault={submitRole}>
      <h3>Permissões</h3>
      <label for="admin-account">Conta</label>
      <select id="admin-account" bind:value={accountId} disabled={busy}>
        <option value="">Escolha uma conta</option>
        {#each accounts as item (item.id)}
          <option value={item.id}>{item.name}{item.isRootAdmin ? " · administrador principal" : item.isAdmin ? " · administrador" : ""}</option>
        {/each}
      </select>
      {#if account?.isRootAdmin}
        <p>A função do administrador principal é permanente.</p>
      {:else}
        <button type="submit" disabled={busy || !account}>
          {account?.isAdmin ? "Remover permissão" : "Conceder permissão de administrador"}
        </button>
      {/if}
    </form>

    <form on:submit|preventDefault={submitMerge} aria-describedby="merge-help">
      <h3>Mesclar contas</h3>
      <p id="merge-help">Transfere partidas, campeonatos, modelos do servidor e demais vínculos para a conta de destino. A exclusão da conta de origem é definitiva.</p>
      <label for="merge-source">Conta a excluir</label>
      <select id="merge-source" bind:value={sourceId} disabled={busy} required>
        <option value="">Escolha a conta de origem</option>
        {#each accounts.filter(item => !item.isRootAdmin) as item (item.id)}
          <option value={item.id}>{item.name}</option>
        {/each}
      </select>
      <label for="merge-survivor">Conta que permanece</label>
      <select id="merge-survivor" bind:value={survivorId} disabled={busy} required>
        <option value="">Escolha a conta de destino</option>
        {#each accounts.filter(item => item.id !== sourceId) as item (item.id)}
          <option value={item.id}>{item.name}</option>
        {/each}
      </select>
      <button type="submit" disabled={busy || !source || !survivor}>Mesclar contas</button>
    </form>

    <form on:submit|preventDefault={submitRetention} aria-describedby="retention-help">
      <h3>Exclusão automática de jogos</h3>
      <p id="retention-help">Informe os prazos em horas. Deixe em branco para manter os jogos daquela categoria. Jogos em andamento são preservados.</p>
      <label for="unstarted-hours">Jogos não iniciados · horas desde a última alteração</label>
      <input id="unstarted-hours" type="number" min="1" max="87600" step="1" bind:value={unstartedHours} disabled={busy} />
      <label for="finished-hours">Jogos finalizados · horas desde o fim da partida</label>
      <input id="finished-hours" type="number" min="1" max="87600" step="1" bind:value={finishedHours} disabled={busy} />
      <button type="submit" disabled={busy || !retentionDirty}>Salvar prazos</button>
    </form>
  {:else if busy}
    <p role="status">Carregando…</p>
  {:else}
    <button type="button" on:click={load}>Tentar de novo</button>
  {/if}
  {#if message}<p role="status">{message}</p>{/if}
  {#if error}<p class="error" role="alert">{error}</p>{/if}
</dialog>

<style>
  dialog {
    box-sizing: border-box;
    width: min(32rem, calc(100% - 2rem));
    max-height: calc(100% - 2rem);
    padding: 1.25rem;
    border: 1px solid var(--ui-border, #bbb);
    border-radius: 0.75rem;
    background: var(--ui-bg, white);
    color: var(--ui-text, #181818);
  }
  dialog::backdrop { background: rgb(0 0 0 / 50%); }
  header { display: flex; gap: 0.5rem; justify-content: space-between; align-items: center; }
  h2 { margin: 0; font-size: 1.25rem; }
  h3, p { margin: 0; }
  h3 { font-size: 1rem; }
  form { display: grid; gap: 0.6rem; margin-block: 1rem; }
  form > button { justify-self: start; }
  dialog > p { margin-block: 0.75rem; }
  button, input, select {
    min-width: 0;
    font: inherit;
    padding: 0.45rem 0.65rem;
    border: 1px solid var(--ui-border, #bbb);
    border-radius: 0.4rem;
    background: var(--ui-control, var(--ui-bg, white));
    color: inherit;
  }
  button:enabled { cursor: pointer; }
  button:disabled { opacity: 0.55; }
  .error { color: var(--ui-danger, #a10c20); }
</style>
