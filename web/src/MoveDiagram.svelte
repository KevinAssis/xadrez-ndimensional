<script lang="ts">
  import { AXIS_LABELS } from "./piece-options.js";
  import { markLabels, type Dimension, type Example } from "./piece-help.js";

  export let dimension: Dimension;
  export let example: Example;

  const cell = 34;
  const left = 27;
  const top = 7;

  $: points = [
    { at: Array<number>(dimension).fill(0), mark: "origin" as const },
    ...example.points,
  ].map((point, index) => ({ ...point, index }));
  $: minX = Math.min(-1, ...points.map(p => p.at[0]));
  $: maxX = Math.max(2, ...points.map(p => p.at[0])) + (example.edge ? 0 : 1);
  $: minZ = Math.min(-1, ...points.map(p => p.at[1]));
  $: maxZ = Math.max(2, ...points.map(p => p.at[1])) + 1;
  $: columns = Array.from({ length: maxX - minX + 1 }, (_, i) => minX + i);
  $: rows = Array.from({ length: maxZ - minZ + 1 }, (_, i) => maxZ - i);
  const sliceKey = (at: number[]) => at.slice(2).join(",");
  $: slices = [...new Set(points.map(p => sliceKey(p.at)))];
  $: width = left + cell * columns.length + 16;
  $: height = top + cell * rows.length + 32;
  $: centerX = (x: number) => left + (x - minX + 0.5) * cell;
  $: centerY = (z: number) => top + (maxZ - z + 0.5) * cell;
  $: lastRouteIndex = points.findIndex(p => p.mark === "target" || p.mark === "capture");
  $: segments = points.slice(1, lastRouteIndex + 1).map((to, i) => ({ from: points[i], to }));

  function sliceLabel(key: string): string {
    if (key === "") return "Plano X–Z";
    return key.split(",").map((value, i) => AXIS_LABELS[i + 2] + " = " + value).join(" · ");
  }
</script>

<figure>
  <div class="slices" class:single={slices.length === 1}>
    {#each slices as slice (slice)}
      {@const offset = slice.split(",").reduce((sum, value) => sum + Number(value), 0)}
      <div class="slice">
        <div class="slice-label">{sliceLabel(slice)}</div>
        <svg viewBox="0 0 {width} {height}" aria-hidden="true">
          {#each rows as z (z)}
            <text class="axis" x={left - 5} y={centerY(z)} text-anchor="end">{z}</text>
            {#each columns as x (x)}
              <rect x={centerX(x) - cell / 2} y={centerY(z) - cell / 2} width={cell} height={cell}
                fill={(x + z + offset) % 2 === 0 ? "#edf1eb" : "#c7d8cf"} />
            {/each}
          {/each}
          {#if example.edge}
            <line class="edge" x1={width - 16} x2={width - 16} y1={top} y2={top + cell * rows.length} />
          {/if}
          {#each columns as x (x)}
            <text class="axis" x={centerX(x)} y={height - 20} text-anchor="middle">{x}</text>
          {/each}
          <text class="axis axis-name" x={left + cell * columns.length / 2} y={height - 5} text-anchor="middle">X</text>
          <text class="axis axis-name" x={9} y={9}>Z</text>
          {#each segments as { from, to } (to.index)}
            {#if sliceKey(from.at) === slice && sliceKey(to.at) === slice}
              <line class="route" class:leap={example.leap}
                x1={centerX(from.at[0])} y1={centerY(from.at[1])}
                x2={centerX(to.at[0])} y2={centerY(to.at[1])} />
            {/if}
          {/each}
          {#each points.filter(p => sliceKey(p.at) === slice) as { at, mark, index } (index)}
            <g class="mark {mark}" transform="translate({centerX(at[0])} {centerY(at[1])})">
              {#if mark === "screen" || mark === "wall" || mark === "duck" || mark === "rook"}
                <rect x="-11" y="-11" width="22" height="22" rx="3" />
              {:else}
                <circle r="11" />
              {/if}
              <text text-anchor="middle" y="0.6">{index + 1}</text>
            </g>
          {/each}
        </svg>
      </div>
    {/each}
  </div>
  <figcaption>
    <p>{example.note}</p>
    <ol aria-label="Casas do diagrama">
      {#each points as { at, mark, index } (index)}
        <li>
          <span class="tag {mark}" aria-hidden="true">{index + 1}</span>
          <span>{mark === "origin" ? "Origem" : markLabels[mark]} <code>({at.join(", ")})</code></span>
        </li>
      {/each}
    </ol>
  </figcaption>
</figure>

<style>
  figure { margin: 0; }
  .slices {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(min(100%, 126px), 1fr));
    gap: 8px;
    align-items: start;
  }
  .slices.single { grid-template-columns: minmax(0, 370px); }
  .slice {
    padding: 6px 8px 3px;
    background: #f6f8f5;
    color: #243535;
    border: 1px solid #c7d8cf;
    border-radius: 10px;
    text-align: center;
  }
  .slice-label { font: 700 0.84rem system-ui, sans-serif; padding: 4px; }
  svg { display: block; width: 100%; max-height: 265px; }
  .axis { font-size: 10px; dominant-baseline: middle; fill: #354a45; }
  .axis-name { font-weight: 700; }
  .route { stroke: #44685d; stroke-width: 2.3; }
  .route.leap { stroke-dasharray: 5 4; }
  .edge { stroke: #274c3f; stroke-width: 3; }
  .mark { fill: var(--marker); }
  .mark text { fill: white; dominant-baseline: middle; font-size: 13px; font-weight: 700; }
  .origin { --marker: #263b52; }
  .pass, .pivot { --marker: #4b5f6d; }
  .target { --marker: #16604b; }
  .capture { --marker: #a02b43; }
  .screen, .wall, .duck, .rook { --marker: #825024; }
  figcaption p { margin: 12px 0 10px; }
  ol { display: flex; gap: 6px 14px; flex-wrap: wrap; padding: 0; margin: 0; list-style: none; }
  li { display: flex; align-items: baseline; gap: 5px; font-size: 0.88rem; }
  .tag { background: var(--marker); color: white; border-radius: 50%; min-width: 1.35em; text-align: center; font-weight: 700; }
  .tag:is(.screen, .wall, .duck, .rook) { border-radius: 3px; }
  code { white-space: nowrap; }
</style>
