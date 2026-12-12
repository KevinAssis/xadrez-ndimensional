<script lang="ts">
  import { tick } from "svelte";
  import type { PieceKind } from "@core";
  import MoveDiagram from "./MoveDiagram.svelte";
  import { pieceOptions } from "./piece-options.js";
  import { axesLessons, exactSlide, pieceArticle, type Dimension } from "./piece-help.js";

  const pieces = [...pieceOptions, { kind: "duck" as const, label: "Pato", minDim: 2, aliases: "duck" }]
    .sort((a, b) => a.label.localeCompare(b.label, "pt-BR"));
  const dimensions = [2, 3, 4] as const;

  let dialog: HTMLDialogElement;
  let articlePane: HTMLElement;
  let heading: HTMLElement;
  let dimension: Dimension = 2;
  let selected: PieceKind | "" = "";
  let query = "";
  let exampleIndex = 0;

  const searchable = (value: string) => value.normalize("NFD").replace(/\p{Diacritic}/gu, "").trim().toLowerCase();

  $: filtered = pieces.filter(piece =>
    searchable([piece.label, piece.kind, piece.aliases].join(" ")).includes(searchable(query)));
  $: chosen = pieces.find(piece => piece.kind === selected);
  $: available = chosen && dimension >= chosen.minDim;
  $: article = chosen && available ? pieceArticle(chosen.kind, dimension) : null;
  $: lessonExamples = dimension === 2 ? [exactSlide(2, 1), exactSlide(2, 2)] : [exactSlide(dimension, 1), exactSlide(dimension, dimension)];
  $: examples = chosen ? article?.examples ?? [] : lessonExamples;

  export function open(d?: number, kind?: PieceKind): void {
    selected = kind ?? "";
    query = "";
    dimension = d === 3 || d === 4 ? d : 2;
    exampleIndex = 0;
    dialog.showModal();
    articlePane.scrollTop = 0;
  }

  async function selectPiece(kind: PieceKind | "") {
    selected = kind;
    const piece = pieces.find(piece => piece.kind === kind);
    if (piece && dimension < piece.minDim) dimension = piece.minDim as Dimension;
    exampleIndex = 0;
    await tick();
    articlePane.scrollTop = 0;
    heading.focus({ preventScroll: true });
  }

  function selectDimension(d: Dimension) {
    dimension = d;
    exampleIndex = 0;
  }
</script>

<dialog bind:this={dialog} aria-labelledby="piece-help-title">
  <div class="help-layout">
    <header>
      <h2 id="piece-help-title">Ajuda das peças</h2>
      <form method="dialog">
        <button class="close" aria-label="Fechar ajuda das peças">✕</button>
      </form>
    </header>

    <nav aria-label="Índice da ajuda">
      <button class="lesson-button" class:active={!selected} aria-current={!selected ? "page" : undefined}
        on:click={() => selectPiece("")}>Como ler o tabuleiro</button>
      <label for="piece-help-search">Buscar peça</label>
      <input id="piece-help-search" type="search" bind:value={query} placeholder="Ex.: Camelo" />
      <label class="mobile-index" for="piece-help-select">Peça</label>
      <select class="mobile-index" id="piece-help-select" value={selected}
        on:change={(event) => selectPiece(event.currentTarget.value as PieceKind | "")}>
        <option value="">Como ler o tabuleiro</option>
        {#if chosen && !filtered.includes(chosen)}
          <option value={chosen.kind}>{chosen.label}</option>
        {/if}
        {#each filtered as piece (piece.kind)}
          <option value={piece.kind}>{piece.label}</option>
        {/each}
      </select>
      {#if !filtered.length}<p class="muted">Nenhuma peça encontrada.</p>{/if}
      <ul class="piece-index">
        {#each filtered as piece (piece.kind)}
          <li><button class:active={selected === piece.kind} aria-current={selected === piece.kind ? "page" : undefined}
            on:click={() => selectPiece(piece.kind)}>
            {piece.label}
            {#if piece.minDim > 2}<small>{piece.minDim}D+</small>{/if}
          </button></li>
        {/each}
      </ul>
    </nav>

    <article bind:this={articlePane}>
      <div class="dimensions" role="group" aria-label="Dimensão dos exemplos">
        {#each dimensions as d (d)}
          <button aria-pressed={dimension === d} class:active={dimension === d}
            on:click={() => selectDimension(d)}>{d}D</button>
        {/each}
      </div>
      <h3 bind:this={heading} tabindex="-1">{chosen?.label ?? "Como ler o tabuleiro"}</h3>
      {#if chosen && !available}
        <p>{chosen.label} requer um tabuleiro de pelo menos {chosen.minDim} dimensões.</p>
        <button on:click={() => selectDimension(chosen.minDim as Dimension)}>Ver em {chosen.minDim}D</button>
      {:else}
        {#if article?.intro}<p class="intro">{article.intro}</p>{/if}
        {#if chosen}
          <details>
            <summary>Como ler as casas em {dimension}D</summary>
            {#each axesLessons[dimension] as lesson}<p>{lesson}</p>{/each}
          </details>
        {:else}
          {#each axesLessons[dimension] as lesson}<p>{lesson}</p>{/each}
          <p>Siga as casas numeradas. Cada quadro mostra um recorte de uma fatia. As coordenadas são relativas à origem da peça e os diagramas seguem a ordem X, Z, Y, W conforme a dimensão.</p>
        {/if}
        {#if examples.length}
          <section aria-label="Exemplos de movimento">
            <h4>{examples.length === 1 ? examples[0].title : "Exemplos de movimento"}</h4>
            {#if examples.length > 1}
              <div class="examples" role="group" aria-label="Escolher exemplo">
                {#each examples as example, i (i)}
                  <button aria-pressed={exampleIndex === i} class:active={exampleIndex === i}
                    on:click={() => { exampleIndex = i; }}>{example.title}</button>
                {/each}
              </div>
            {/if}
            <MoveDiagram {dimension} example={examples[exampleIndex]} />
          </section>
        {/if}
        {#if article?.notes?.length}
          <h4>Detalhes da regra</h4>
          <ul class="notes">
            {#each article.notes as note}<li>{note}</li>{/each}
          </ul>
        {/if}
        {#if !chosen}
          <h4>Casas ocupadas</h4>
          <p>Em geral, você pode terminar em uma casa vazia ou capturar uma peça adversária no destino. Em um deslizamento, a primeira ocupação interrompe o caminho. Um salto direto passa por cima das casas intermediárias. As peças que usam apoios têm regras próprias, descritas nas suas páginas.</p>
        {/if}
      {/if}
    </article>
  </div>
</dialog>

<style>
  dialog {
    padding: 0;
    width: min(980px, calc(100% - 24px));
    max-width: none;
    max-height: none;
    color: var(--ui-text, #18272b);
    background: var(--ui-card, white);
    border: 1px solid var(--ui-border, #cfd9d6);
    border-radius: 16px;
    box-shadow: 0 18px 60px #06171f55;
    font: 1rem/1.5 system-ui, sans-serif;
  }
  dialog::backdrop { background: #0d1928ad; }
  .help-layout {
    display: grid;
    grid-template-columns: minmax(175px, 24%) minmax(0, 1fr);
    grid-template-rows: auto minmax(0, 1fr);
    height: min(790px, calc(100dvh - 24px));
  }
  header {
    grid-column: 1 / -1;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    padding: 10px 20px;
    border-bottom: 1px solid var(--ui-border, #cfd9d6);
  }
  h2, h3, h4 { line-height: 1.15; }
  h2 { font-size: 1.15rem; margin: 0; }
  h3 { font-size: clamp(1.55rem, 4vw, 2.25rem); margin: 12px 0; }
  h4 { font-size: 1rem; margin: 18px 0 8px; }
  p { margin: 8px 0 12px; }
  .intro { font-size: 1.06rem; }
  .muted { font-size: 0.86rem; color: var(--ui-muted, #475660); }
  nav, article { overflow: auto; overscroll-behavior: contain; }
  nav { padding: 12px; border-right: 1px solid var(--ui-border, #cfd9d6); }
  article { padding: 16px 22px 24px; }
  button, input, select {
    box-sizing: border-box;
    font: inherit;
    color: inherit;
    background: var(--ui-subtle, #eff3f1);
    border: 1px solid var(--ui-border, #cfd9d6);
    border-radius: 8px;
    padding: 5px 9px;
  }
  button, summary { cursor: pointer; }
  .close { min-width: 36px; min-height: 36px; }
  :is(button, input, select, summary, h3):focus-visible {
    outline: 2px solid var(--ui-primary, #24684e);
    outline-offset: 2px;
  }
  button:hover { border-color: var(--ui-primary, #24684e); }
  button.active {
    background: color-mix(in srgb, var(--ui-primary, #24684e) 17%, var(--ui-card, white));
    border-color: var(--ui-primary, #24684e);
    font-weight: 650;
  }
  label { display: block; font-size: 0.85rem; font-weight: 650; }
  input, select { width: 100%; min-width: 0; }
  .lesson-button { width: 100%; text-align: left; margin-bottom: 10px; }
  .piece-index { padding: 0; margin: 8px 0 0; list-style: none; display: grid; gap: 3px; }
  .piece-index button {
    width: 100%;
    text-align: left;
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: 4px;
    background: transparent;
  }
  .dimensions, .examples { display: flex; flex-wrap: wrap; gap: 6px; }
  .dimensions button { min-width: 44px; }
  .examples { margin-bottom: 10px; }
  .examples button { font-size: 0.9rem; }
  details { font-size: 0.92rem; margin: 12px 0; }
  summary { width: fit-content; font-weight: 650; }
  .notes { margin: 0; padding-left: 1.2rem; }
  .notes li + li { margin-top: 5px; }
  .mobile-index { display: none; }

  @media (max-width: 620px) {
    .help-layout { grid-template-columns: minmax(0, 1fr); grid-template-rows: auto auto minmax(0, 1fr); }
    header { padding: 8px 12px; }
    nav {
      display: grid;
      grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
      gap: 4px 8px;
      padding: 8px 12px;
      border-right: 0;
      border-bottom: 1px solid var(--ui-border, #cfd9d6);
    }
    nav input { grid-column: 1; grid-row: 2; }
    nav select { grid-column: 2; }
    .muted { grid-column: 1 / -1; margin: 0; }
    .mobile-index { display: block; }
    .piece-index, .lesson-button { display: none; }
    article { padding: 12px 12px 18px; }
  }
</style>
