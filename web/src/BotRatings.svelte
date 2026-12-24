<script lang="ts">
  import { BOT_LEVELS, hasDeepSearch, type BotLevel } from "@core/bots";
  import { profiles as nodeProfiles, ratings as nodeRatings, ratingsAtLimitAsDraw as nodeTotals } from "../../docs/dados/elo-classico-2026-12-24/nos-result.json";
  import { profiles as timedProfiles, ratings as pcRatings, ratingsAtLimitAsDraw as pcTotals } from "../../docs/dados/elo-classico-2026-12-24/pc-result.json";
  import { ratings as midRatings, ratingsAtLimitAsDraw as midTotals } from "../../docs/dados/elo-classico-2026-12-24/android-result.json";
  import { ratings as entryRatings, ratingsAtLimitAsDraw as entryTotals } from "../../docs/dados/elo-classico-2026-12-24/android-entrada-result.json";
  import { matches as stockfishPilot } from "../../docs/dados/elo-meta-2000/lite-2000.json";
  import { combined as level5Retest, independent as level5Validation, anchorElo as level5Anchor } from "../../docs/dados/elo-meta-2000/nivel5-validacao-resumo.json";
  import { rows as longerResults, stockfishSearch } from "../../docs/dados/elo-tempo-longo/resumo.json";

  export let level: BotLevel;

  interface Rating {
    elo: number;
    low: number;
    high: number;
    games: number;
  }

  interface LongerResult {
    id: string;
    device: string;
    level: string;
    seconds: number;
    anchor: number | null;
    rating: Rating | null;
    wins: number;
    draws: number;
    losses: number;
    total: number;
    averageNodes: number | null;
    anticipation?: { hits: number; turns: number };
  }

  type View = "nodes" | "pc" | "mid" | "entry";
  type Ratings = Record<string, Rating | undefined>;
  const results: Record<View, { ratings: Ratings; totals: Ratings }> = {
    nodes: { ratings: nodeRatings, totals: nodeTotals },
    pc: { ratings: pcRatings, totals: pcTotals },
    mid: { ratings: midRatings, totals: midTotals },
    entry: { ratings: entryRatings, totals: entryTotals },
  };
  const nodes = Object.entries(nodeProfiles).map(([id, profile]) => ({
    id, level: profile.level, value: "maxNodes" in profile ? profile.maxNodes : 0,
  }));
  const times = Object.entries(timedProfiles).map(([id, profile]) => ({
    id, level: profile.level, value: profile.maxMs,
  }));
  const stockfishWins = stockfishPilot.filter(match => match.reason === "mate" && match.score === 1).length;

  let view: View = "nodes";
  let open = false;
  let openLonger = false;
  let longerDevice = "PC";
  let measured: LongerResult[] = [];
  $: measured = (longerResults as LongerResult[]).filter(row => row.level === level);
  $: devices = ["PC", "Android intermediário", "Android de entrada"].filter(device => measured.some(row => row.device === device));
  $: if (!devices.includes(longerDevice)) longerDevice = "PC";
  $: longerRows = measured.filter(row => row.device === longerDevice);
  $: longerSearch = longerRows.filter(row => !row.anticipation && row.averageNodes !== null);
  $: longerAnchor = longerRows.find(row => row.anchor !== null)?.anchor;
  $: hasAnticipation = longerRows.some(row => row.anticipation);
  const number = (value: number) => value.toLocaleString("pt-BR");
  const decimal = (value: number) => value.toLocaleString("pt-BR", { maximumFractionDigits: 1 });
  const delta = (value: number) => value > 0 ? "+" + number(value) : number(value);
  $: activeView = hasDeepSearch(level) ? view : "nodes";
  $: byNodes = activeView === "nodes";
  $: rows = (byNodes ? nodes : times).filter(profile => profile.level === level);
  $: selected = results[activeView];

  function labelFor(value: number, nodes: boolean): string {
    if (nodes) return value ? value.toLocaleString("pt-BR") + " nós" : "Sem busca";
    return value >= 1000 ? (value / 1000).toLocaleString("pt-BR") + " s" : value + " ms";
  }
</script>

<details bind:open>
  <summary>Elo no xadrez clássico</summary>
  {#if open}
    {#if level === "stockfish"}
      <div class="ratings">
        <small>
          {stockfishWins} vitórias em {stockfishPilot.length} partidas com 100 ms por lance no Android de entrada simulado,
          contra a referência Stockfish 18 configurada para 2.000 na bancada.
        </small>
      </div>
    {:else}
    <div class="ratings">
      {#if hasDeepSearch(level)}
        <label>
          Controle de busca
          <select bind:value={view}>
            <option value="nodes">Por nós</option>
            <option value="pc">Por tempo · PC</option>
            <option value="mid">Por tempo · Android intermediário (simulado)</option>
            <option value="entry">Por tempo · Android de entrada (simulado)</option>
          </select>
        </label>
      {/if}
      <div class="table-scroll">
        <table aria-label={"Estimativas de Elo · " + BOT_LEVELS[level].label}>
          <thead>
            <tr>
              <th scope="col">{byNodes ? "Busca" : "Prazo"}</th>
              <th scope="col">Elo</th>
              <th scope="col">Faixa de 90%</th>
              <th scope="col">Concluídas</th>
            </tr>
          </thead>
          <tbody>
            {#each rows as { id, value } (id)}
              {@const retest = byNodes && level === "mestre" && value === 20_000}
              {@const rating = retest ? level5Retest.rating : selected.ratings[id]}
              {@const total = retest ? level5Retest.games : selected.totals[id]?.games ?? 0}
              <tr>
                <th scope="row">{labelFor(value, byNodes)}{retest ? " · reteste" : ""}</th>
                <td>{rating?.elo ?? "—"}</td>
                <td>{rating ? rating.low + "–" + rating.high : "—"}</td>
                <td>{rating?.games ?? 0}/{total}</td>
              </tr>
            {/each}
          </tbody>
        </table>
      </div>
      <small>
        Xadrez clássico 8×8, estilo Equilibrado, na escala da bancada com Stockfish 18.
        {byNodes ? "O teste por nós usou apenas o teto de nós." : "O teste por tempo usou apenas o prazo por jogada."}
      </small>
      {#if level === "mestre" && byNodes}
        <small>
          O reteste reúne as séries da busca atual contra a referência UCI {level5Anchor}.
          A série independente, sozinha, estimou {level5Validation.rating.elo} Elo
          ({level5Validation.rating.low}–{level5Validation.rating.high}) em {level5Validation.completed} de {level5Validation.games} partidas concluídas.
        </small>
      {/if}
    </div>
    {/if}
    {#if measured.length}
      <details class="longer" bind:open={openLonger}>
        <summary>1 s a 60 s · estudo piloto</summary>
        {#if openLonger}
          <div class="ratings">
            {#if devices.length > 1}
              <label>
                Aparelho
                <select bind:value={longerDevice}>
                  {#each devices as device (device)}
                    <option value={device}>{device}{device === "PC" ? "" : " (simulado)"}</option>
                  {/each}
                </select>
              </label>
            {/if}
            <div class="table-scroll">
              <table aria-label="Estimativas piloto de Elo por prazo">
                <thead>
                  <tr>
                    <th scope="col">Prazo</th>
                    <th scope="col">{hasAnticipation ? "Elo / diferença" : "Elo"}</th>
                    <th scope="col">Faixa de 90%</th>
                    <th scope="col">V–E–D</th>
                    <th scope="col">Desfechos</th>
                  </tr>
                </thead>
                <tbody>
                  {#each longerRows as row (row.id)}
                    {@const format = row.anticipation ? delta : number}
                    <tr>
                      <th scope="row">{row.seconds} s{row.anticipation ? " · antecipação" : ""}</th>
                      <td>{row.rating ? format(row.rating.elo) : "—"}</td>
                      <td>{row.rating ? format(row.rating.low) + " a " + format(row.rating.high) : "—"}</td>
                      <td>{row.wins}–{row.draws}–{row.losses}</td>
                      <td>{row.wins + row.draws + row.losses}/{row.total}</td>
                    </tr>
                  {/each}
                </tbody>
              </table>
            </div>
            <small>
              Cores trocadas e até 12 meios-lances a partir de cada posição clássica.
              V–E–D indica vitórias, empates e derrotas. Desfechos incluem adjudicação pelo Stockfish 18.
              A estimativa exige desfechos com as duas cores.
              {#if longerAnchor != null}
                Elo na escala da bancada, com referência UCI {number(longerAnchor)}.
              {/if}
            </small>
            {#if longerSearch.length}
              <small>
                Média de nós no turno do bot.
                {#each longerSearch as row (row.id)}
                  {row.seconds} s · {number(row.averageNodes ?? 0)}.
                {/each}
              </small>
            {/if}
            {#if level === "stockfish" && stockfishSearch.length}
              <small>
                Profundidade média nas mesmas {stockfishSearch[0].positions} posições de teste.
                {#each stockfishSearch as result (result.seconds)}
                  {result.seconds} s · {decimal(result.depth)} meios-lances.
                {/each}
              </small>
            {/if}
            {#if hasAnticipation}
              <small>
                Antecipação mede a diferença de Elo contra o mesmo bot sem antecipar, com prazo igual para os dois.
                {#each longerRows as row (row.id)}
                  {#if row.anticipation}
                    {row.seconds} s · {row.anticipation.hits}/{row.anticipation.turns} previsões reaproveitadas.
                  {/if}
                {/each}
              </small>
            {/if}
          </div>
        {/if}
      </details>
    {/if}
  {/if}
</details>

<style>
  details { flex-basis: 100%; min-inline-size: 0; align-self: start; font-size: 0.875rem; }
  .longer { margin-block: 8px 0; }
  summary { cursor: pointer; color: var(--ui-muted); width: fit-content; }
  .ratings { display: grid; gap: 8px; margin-block: 6px; }
  label { display: grid; gap: 3px; justify-items: start; }
  select { max-inline-size: 100%; }
  .table-scroll { overflow-x: auto; }
  table { border-collapse: collapse; font-variant-numeric: tabular-nums; }
  th, td { padding: 4px 8px; white-space: nowrap; text-align: end; border-bottom: 1px solid var(--ui-border); }
  th:first-child { padding-inline-start: 0; text-align: start; }
  tbody th { font-weight: normal; }
  small { color: var(--ui-muted); }
</style>
