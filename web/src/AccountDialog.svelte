<script lang="ts">
  import { onMount } from "svelte";
  import type { AccountTransfer } from "./account-transfers";

  export let mode: "transfer" | "password";
  export let userId: string;
  export let isAdmin: boolean;
  export let offers: AccountTransfer[];
  export let onClose: () => void;
  export let loadAccounts: () => Promise<{ id: string; name: string }[]>;
  export let sendOffer: (toId: string, includeTemplates: boolean) => Promise<void>;
  export let acceptOffer: (id: string) => Promise<void>;
  export let removeOffer: (id: string) => Promise<void>;
  export let resetPassword: (id: string, password: string) => Promise<void>;

  let dialog: HTMLDialogElement;
  let accounts: { id: string; name: string }[] = [];
  let targetId = "";
  let includeTemplates = false;
  let password = "";
  let accountsError = "";
  let error = "";
  let message = "";
  let busy = false;
  let loadingAccounts = true;

  $: incoming = offers.filter((offer) => offer.toId === userId);
  $: outgoing = offers.find((offer) => offer.fromId === userId);

  async function refreshAccounts(): Promise<void> {
    loadingAccounts = true;
    accountsError = "";
    try {
      accounts = (await loadAccounts()).filter((account) => account.id !== userId);
    } catch (e) {
      accountsError = e instanceof Error ? e.message : "Não foi possível carregar as contas.";
    } finally {
      loadingAccounts = false;
    }
  }

  onMount(() => {
    dialog.showModal();
    void refreshAccounts();
  });

  async function run(action: () => Promise<void>, success: string): Promise<void> {
    if (busy) return;
    busy = true;
    error = "";
    message = "";
    try {
      await action();
      message = success;
    } catch (e) {
      error = e instanceof Error ? e.message : "Não foi possível concluir a ação.";
    } finally {
      busy = false;
    }
  }

  function submitOffer(): void {
    if (!targetId) return;
    const name = accounts.find((account) => account.id === targetId)?.name;
    if (!name || !confirm(`Oferecer a transferência para ${name}? ${isAdmin
      ? "Sua conta continuará ativa após o aceite."
      : "Sua conta será excluída quando a outra conta aceitar."}`)) return;
    void run(async () => {
      await sendOffer(targetId, includeTemplates);
      targetId = "";
      includeTemplates = false;
    }, "Oferta enviada.");
  }

  function accept(offer: AccountTransfer): void {
    if (!confirm(`Aceitar a transferência de ${offer.fromName}? ${offer.deletesSource
      ? "A conta de origem será excluída."
      : "A conta de origem continuará ativa."}`)) return;
    void run(() => acceptOffer(offer.id), "Transferência concluída.");
  }

  function submitPassword(): void {
    if (!targetId || password.length < 6) return;
    const name = accounts.find((account) => account.id === targetId)?.name;
    if (!name || !confirm(`Redefinir a senha de ${name} e encerrar as sessões dessa conta?`)) return;
    void run(async () => {
      try {
        await resetPassword(targetId, password);
      } finally {
        password = "";
      }
    }, `Senha de ${name} redefinida.`);
  }
</script>

<dialog bind:this={dialog} aria-labelledby="account-dialog-title" on:close={onClose}>
  <header>
    <h2 id="account-dialog-title">{mode === "transfer" ? "Transferir jogos" : "Redefinir senha"}</h2>
    <button type="button" on:click={() => dialog.close()}>Fechar</button>
  </header>

  {#if mode === "transfer"}
    {#if incoming.length}
      <section aria-labelledby="incoming-title">
        <h3 id="incoming-title">Ofertas recebidas</h3>
        {#each incoming as offer (offer.id)}
          <div class="offer">
            <p><strong>{offer.fromName}</strong> ofereceu os jogos que criou e suas participações{offer.includeTemplates ? ", além dos modelos globais" : ""}.</p>
            <p>{offer.deletesSource ? "A conta de origem será excluída após o aceite." : "A conta de origem continuará ativa após o aceite."}</p>
            <div class="actions">
              <button type="button" disabled={busy} on:click={() => accept(offer)}>Aceitar</button>
              <button type="button" disabled={busy} on:click={() => run(() => removeOffer(offer.id), "Oferta recusada.")}>Recusar</button>
            </div>
          </div>
        {/each}
      </section>
    {/if}

    {#if outgoing}
      <section aria-labelledby="outgoing-title">
        <h3 id="outgoing-title">Oferta enviada</h3>
        <p>Aguardando o aceite de <strong>{outgoing.toName}</strong>{outgoing.includeTemplates ? ". A oferta inclui modelos globais." : "."}</p>
        <button type="button" disabled={busy} on:click={() => run(() => removeOffer(outgoing.id), "Oferta cancelada.")}>Cancelar oferta</button>
      </section>
    {/if}
  {/if}

  {#if mode === "password" || !outgoing}
    {#if mode === "transfer"}
      <p>A outra conta precisa aceitar para receber todos os jogos que você criou e todos os seus lugares em partidas. {isAdmin ? "A conta admin continua ativa." : "A sua conta será excluída quando a oferta for aceita."}</p>
    {:else}
      <p>A nova senha encerra as sessões abertas da conta selecionada.</p>
    {/if}

    <form on:submit|preventDefault={mode === "transfer" ? submitOffer : submitPassword}>
      <label for="account-target">{mode === "transfer" ? "Conta de destino" : "Conta"}</label>
      <select id="account-target" bind:value={targetId} disabled={busy || loadingAccounts} required>
        <option value="">{loadingAccounts ? "Carregando contas…" : "Selecione uma conta"}</option>
        {#each accounts as account (account.id)}
          <option value={account.id}>{account.name}</option>
        {/each}
      </select>
      {#if accountsError}
        <p role="alert">{accountsError} <button type="button" on:click={refreshAccounts}>Tentar de novo</button></p>
      {:else if !loadingAccounts && accounts.length === 0}
        <p>Nenhuma outra conta está cadastrada.</p>
      {/if}

      {#if mode === "transfer"}
        <label class="choice">
          <input type="checkbox" bind:checked={includeTemplates} disabled={busy} />
          Incluir modelos globais que criei
        </label>
        <button type="submit" disabled={busy || !targetId}>Enviar oferta</button>
      {:else}
        <label for="account-new-password">Nova senha</label>
        <input id="account-new-password" type="password" autocomplete="new-password" minlength="6" bind:value={password} disabled={busy} required />
        <button type="submit" disabled={busy || !targetId || password.length < 6}>Redefinir senha</button>
      {/if}
    </form>
  {/if}

  {#if message}<p role="status">{message}</p>{/if}
  {#if error}<p class="error" role="alert">{error}</p>{/if}
</dialog>

<style>
  dialog {
    box-sizing: border-box;
    width: min(32rem, calc(100% - 2rem));
    max-height: calc(100% - 2rem);
    overflow: auto;
    padding: 1.25rem;
    border: 1px solid var(--ui-border, #bbb);
    border-radius: 0.75rem;
    background: var(--ui-bg, white);
    color: var(--ui-text, #181818);
  }
  dialog::backdrop { background: rgb(0 0 0 / 50%); }
  header, .actions, .choice { display: flex; gap: 0.5rem; align-items: center; }
  header { justify-content: space-between; }
  h2 { margin: 0; font-size: 1.25rem; }
  h3 { font-size: 1rem; }
  p { line-height: 1.45; overflow-wrap: anywhere; }
  .offer { padding: 0 0.75rem 0.75rem; margin-bottom: 0.75rem; border: 1px solid var(--ui-border, #bbb); border-radius: 0.5rem; }
  form { display: grid; gap: 0.6rem; }
  form > button { justify-self: start; }
  button, select, input[type="password"] {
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
