<script lang="ts">
  // Two or three portfolios' heatmaps compared on one grid, like an image-compare slider:
  // each portfolio's heatmap is drawn once, the charts are stacked, and each shows only its
  // own range of columns (CSS clipping). Dragging a line between two portfolios moves only
  // the clipping, so no cell is redrawn. With three portfolios, when the two lines meet (the
  // middle portfolio hidden) a padlock appears: locked, they move as one, to compare the first
  // portfolio with the last.
  import Chart from "./charts/Chart.svelte";
  import { HEATMAP_GRID, heatmapLayerOption, heldFor, type Compared, type HeatmapGrid } from "./charts/options";
  import { monthName, pct } from "./format";

  let {
    grid,
    portfolios,
    real,
    stale,
    height,
    label,
    theme,
  }: {
    grid: HeatmapGrid;
    portfolios: Compared[];
    real: boolean;
    stale: boolean;
    height: number;
    label: string;
    theme: string; // the options are rebuilt when it changes
  } = $props();

  const columns = $derived(grid.held.length);
  // one chart per portfolio, rebuilt only when the data or the theme change
  const layers = $derived.by(() => {
    void theme;
    return portfolios.map((_, k) => heatmapLayerOption(grid, k, real));
  });

  // dividers[i]: the first column of portfolio i + 1. Where the visitor put the lines is kept
  // with the portfolios and columns it was for; for any other (a portfolio added or removed),
  // the lines are spaced evenly. Derived rather than reset by an effect, so the lines always
  // match the portfolios shown, even within the update that changes them.
  const layout = $derived(`${portfolios.map((p) => p.slot).join(",")}/${columns}`);
  let placed = $state<{ layout: string; dividers: number[]; locked: boolean } | null>(null);
  const dividers = $derived(
    placed?.layout === layout
      ? placed.dividers
      : Array.from({ length: portfolios.length - 1 }, (_, i) => Math.round(((i + 1) * columns) / portfolios.length)),
  );
  // the two lines of three portfolios meet: the middle one is hidden
  const together = $derived(dividers.length === 2 && dividers[0] === dividers[1]);
  // a lock only holds lines that meet
  const locked = $derived(together && placed?.layout === layout && placed.locked);
  function place(next: number[], lock = locked) {
    placed = { layout, dividers: next, locked: lock };
  }

  let width = $state(0);
  const plot = $derived(Math.max(1, width - HEATMAP_GRID.left - HEATMAP_GRID.right));
  const x = (column: number) => HEATMAP_GRID.left + (column * plot) / columns;
  const from = (k: number) => (k === 0 ? 0 : dividers[k - 1]);
  const to = (k: number) => (k === portfolios.length - 1 ? columns : dividers[k]);
  const years = (column: number) => (column < columns ? grid.held[column] / 12 : grid.held[columns - 1] / 12 + 0.25);
  // The same positions in CSS, as shares of the chart's width: they follow a change of width
  // (a phone rotated) in the same frame. In pixels they'd keep the old width for a few frames,
  // reaching past a narrowed screen, and a phone would zoom out to show them and stay zoomed out.
  const { left: L, right: R } = HEATMAP_GRID;
  const cssX = (column: number) => `calc(${L}px + (100% - ${L + R}px) * ${column / columns})`;
  const cssSpan = (n: number) => `calc((100% - ${L + R}px) * ${n / columns})`;
  const clip = (k: number) =>
    k === 0
      ? "none"
      : `inset(0 ${k === portfolios.length - 1 ? "0px" : `calc(${R}px + (100% - ${L + R}px) * ${1 - to(k) / columns})`} 0 ${cssX(from(k))})`;

  /** Move divider `i` to `column`, between its neighbours; locked, both move together. Lines
   * that meet but aren't locked come apart: the one on the side it moves to follows. */
  function move(i: number, column: number) {
    if (locked) {
      const c = Math.min(columns, Math.max(0, column));
      place(dividers.map(() => c));
      return;
    }
    if (together && column !== dividers[0]) {
      i = column < dividers[0] ? 0 : 1;
      if (dragging !== null) dragging = i;
    }
    const lo = i > 0 ? dividers[i - 1] : 0;
    const hi = i < dividers.length - 1 ? dividers[i + 1] : columns;
    place(dividers.map((d, j) => (j === i ? Math.min(hi, Math.max(lo, column)) : d)));
  }

  let element: HTMLDivElement;
  let dragging = $state<number | null>(null);

  function columnAt(clientX: number): number {
    const left = element.getBoundingClientRect().left + HEATMAP_GRID.left;
    return Math.round(((clientX - left) / plot) * columns);
  }

  function down(event: PointerEvent, i: number) {
    event.preventDefault();
    (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
    dragging = i;
  }

  // the handle being dragged keeps the pointer, even if the line it moves changes (lines
  // that meet coming apart), so moves go to `dragging`, whichever handle reports them
  function drag(event: PointerEvent) {
    if (dragging !== null) move(dragging, columnAt(event.clientX));
  }

  function key(event: KeyboardEvent, i: number) {
    const step = event.shiftKey ? 4 : 1; // a quarter, or a year
    const next =
      event.key === "ArrowLeft" || event.key === "ArrowDown"
        ? dividers[i] - step
        : event.key === "ArrowRight" || event.key === "ArrowUp"
          ? dividers[i] + step
          : event.key === "Home"
            ? 0
            : event.key === "End"
              ? columns
              : null;
    if (next === null) return;
    event.preventDefault();
    move(i, next);
  }

  // ---- the cell under the pointer, or the one tapped: one for all the layers, with its tooltip

  const rows = $derived(grid.starts.length);
  const plotHeight = $derived(height - HEATMAP_GRID.top - HEATMAP_GRID.bottom);
  const cellWidth = $derived(plot / columns);
  const cellHeight = $derived(plotHeight / rows);
  let selected = $state<{ column: number; row: number } | null>(null);
  // the portfolio whose columns hold `column`
  const owner = (column: number) => dividers.filter((d) => column >= d).length;

  function cellAt(event: PointerEvent | MouseEvent) {
    const r = (event.currentTarget as HTMLElement).getBoundingClientRect();
    const column = Math.floor(((event.clientX - r.left) / r.width) * columns);
    const row = Math.floor(((event.clientY - r.top) / r.height) * rows);
    if (column < 0 || column >= columns || row < 0 || row >= rows) return null;
    // no cell where the window runs past the data
    return grid.values[owner(column)][row][column] == null ? null : { column, row };
  }

  // a mouse selects the cell under it; touch selects the cell tapped (a click, so that
  // scrolling past the heatmap selects nothing), and a second tap, or one elsewhere, clears it
  let pointer = "mouse";
  let hit: HTMLDivElement;
  function hover(event: PointerEvent) {
    pointer = event.pointerType;
    if (pointer === "mouse") selected = cellAt(event);
  }
  function tap(event: MouseEvent) {
    if (pointer === "mouse") return;
    const cell = cellAt(event);
    selected = cell && selected && cell.column === selected.column && cell.row === selected.row ? null : cell;
  }
  // a touch anywhere but on the cells (the labels, a line's handle, the rest of the page)
  $effect(() => {
    if (!selected) return;
    const away = (event: PointerEvent) => {
      if (event.target !== hit) selected = null;
    };
    window.addEventListener("pointerdown", away);
    return () => window.removeEventListener("pointerdown", away);
  });
  // a cell of the columns the lines no longer give it, or of a grid that changed
  $effect(() => {
    if (selected && (selected.column >= columns || selected.row >= rows)) selected = null;
  });

  const tip = $derived.by(() => {
    if (!selected) return null;
    const { column, row } = selected;
    const shown = owner(column);
    return {
      lines: portfolios.map((p, k) => ({ name: p.name, value: pct(grid.values[k][row][column], 1), shown: k === shown })),
      note: `a year, ${heldFor(grid.held[column])} from ${monthName(grid.starts[row])}`,
    };
  });
  // the tooltip beside the cell (right of it, or left where there's no room) and above it
  // (or below, near the top), always within the chart
  let tipWidth = $state(0);
  let tipHeight = $state(0);
  const cellLeft = $derived(selected ? x(selected.column) : 0);
  const cellTop = $derived(selected ? HEATMAP_GRID.top + selected.row * cellHeight : 0);
  const tipLeft = $derived.by(() => {
    const right = cellLeft + cellWidth + 12;
    const left = cellLeft - tipWidth - 12;
    const at = right + tipWidth <= width ? right : left >= 0 ? left : width - tipWidth;
    return Math.max(0, at);
  });
  const tipTop = $derived(cellTop - tipHeight - 8 >= 0 ? cellTop - tipHeight - 8 : cellTop + cellHeight + 8);

  // the handles: one per divider, or one for both where they meet
  const handles = $derived(together ? [0] : dividers.map((_, i) => i));
  const between = (i: number) =>
    together ? `${portfolios[0].name} and ${portfolios[2].name}` : `${portfolios[i].name} and ${portfolios[i + 1].name}`;
</script>

<div class="controls">
  <p class="muted hint">
    Drag the line{portfolios.length > 2 ? "s" : ""} to move the boundar{portfolios.length > 2 ? "ies" : "y"} between the
    portfolios (or focus a handle and use the arrow keys).
    {#if portfolios.length === 3}
      Bring the two lines together and click the padlock to lock them, to compare {portfolios[0].name} with
      {portfolios[2].name}.
    {/if}
  </p>
</div>

<div class="compare" bind:this={element} bind:clientWidth={width}>
  <div class="regions" aria-hidden="true">
    {#each portfolios as p, k (p.slot)}
      {#if to(k) > from(k)}
        <span style:left={cssX(from(k))} style:width={cssSpan(to(k) - from(k))}>{p.name}</span>
      {/if}
    {/each}
  </div>
  <div class="layers" style:height="{height}px">
    {#each layers as option, k (portfolios[k].slot)}
      <div class="layer" style:clip-path={clip(k)}>
        <Chart {option} {height} {stale} {label} decorative={k > 0} />
      </div>
    {/each}
    <!-- the pointer's cells: over the layers, under the lines' handles -->
    <div
      bind:this={hit}
      class="hit"
      aria-hidden="true"
      style:left="{L}px"
      style:right="{R}px"
      style:top="{HEATMAP_GRID.top}px"
      style:height="{plotHeight}px"
      onpointermove={hover}
      onpointerdown={(e) => (pointer = e.pointerType)}
      onpointerleave={(e) => {
        if (e.pointerType === "mouse") selected = null;
      }}
      onclick={tap}
    ></div>
    {#if selected && tip}
      <div
        class="cell"
        style:left={cssX(selected.column)}
        style:top="{cellTop}px"
        style:width={cssSpan(1)}
        style:height="{cellHeight}px"
      ></div>
      <div class="tip" role="status" bind:clientWidth={tipWidth} bind:clientHeight={tipHeight} style:left="{tipLeft}px" style:top="{tipTop}px">
        {#each tip.lines as line (line.name)}
          <div class:shown={line.shown}>{line.name}: {line.value}</div>
        {/each}
        <div class="note">{tip.note}</div>
      </div>
    {/if}
    {#each handles as i (i)}
      {@const column = dividers[i]}
      <div
        class="divider"
        class:dragging={dragging === i}
        style:left={cssX(column)}
        style:top="{HEATMAP_GRID.top}px"
        style:bottom="{HEATMAP_GRID.bottom}px"
      >
        <span
          class="handle"
          role="slider"
          tabindex="0"
          aria-label="Boundary between {between(i)}"
          aria-valuemin={0}
          aria-valuemax={columns}
          aria-valuenow={column}
          aria-valuetext="{years(column)} years held"
          title="{years(column)} years held"
          onpointerdown={(e) => down(e, i)}
          onpointermove={drag}
          onpointerup={() => (dragging = null)}
          onpointercancel={() => (dragging = null)}
          onkeydown={(e) => key(e, i)}>⇔</span
        >
        {#if together}
          <button
            type="button"
            class="lock"
            class:locked
            aria-pressed={locked}
            aria-label={locked ? "Unlock the lines" : `Lock the lines together, to compare ${between(0)}`}
            title={locked ? "Unlock the lines" : "Lock the lines together"}
            onclick={() => place(dividers, !locked)}
          >
            <svg width="14" height="16" viewBox="0 0 14 16" aria-hidden="true">
              <rect x="1.5" y="7" width="11" height="8" rx="1.5" fill="currentColor" />
              <path
                d={locked ? "M4 7V4.5a3 3 0 0 1 6 0V7" : "M4 7V4.5a3 3 0 0 1 5.6-1.5"}
                fill="none"
                stroke="currentColor"
                stroke-width="1.8"
                stroke-linecap="round"
              />
            </svg>
          </button>
        {/if}
      </div>
    {/each}
  </div>
</div>

<style>
  .controls {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 0.5rem 1rem;
    margin: 0.5rem 0 0.25rem;
  }
  .controls .hint {
    margin: 0;
    font-size: 0.9rem;
  }
  .compare {
    position: relative;
    /* nothing drawn here may widen the page (see cssX) */
    overflow: clip;
    margin-top: 0.25rem;
  }
  .regions {
    position: relative;
    height: 1.3rem;
    font-size: 0.8rem;
    color: var(--text-strong);
  }
  .regions span {
    position: absolute;
    top: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    text-align: center;
    border-bottom: 2px solid var(--line);
  }
  .layers {
    position: relative;
  }
  .layer {
    position: absolute;
    inset: 0;
  }
  .hit {
    position: absolute;
    cursor: crosshair;
  }
  .cell {
    position: absolute;
    box-sizing: border-box;
    border: 1.5px solid var(--text-strong);
    pointer-events: none;
  }
  /* like the charts' ECharts tooltips */
  .tip {
    position: absolute;
    z-index: 3;
    max-width: 16rem;
    padding: 0.45rem 0.65rem;
    background: var(--bg-alt);
    border: 1px solid var(--line);
    border-radius: 6px;
    color: var(--text-muted);
    font-size: 13px;
    line-height: 1.5;
    white-space: nowrap;
    pointer-events: none;
  }
  .tip .shown {
    color: var(--text-strong);
    font-weight: 600;
  }
  .divider {
    position: absolute;
    width: 2px;
    margin-left: -1px;
    background: var(--text-strong);
    pointer-events: none;
  }
  .handle {
    position: absolute;
    top: 50%;
    left: 50%;
    width: 28px;
    height: 28px;
    transform: translate(-50%, -50%);
    display: flex;
    align-items: center;
    justify-content: center;
    border-radius: 50%;
    background: var(--text-strong);
    color: var(--bg);
    font-size: 14px;
    line-height: 1;
    cursor: ew-resize;
    pointer-events: auto;
    touch-action: none;
    user-select: none;
    box-shadow: 0 0 0 2px var(--bg);
  }
  .handle:focus-visible {
    outline: 2px solid var(--blue);
    outline-offset: 2px;
  }
  /* the padlock, above the handle where the two lines meet */
  .lock {
    position: absolute;
    top: calc(50% - 46px);
    left: 50%;
    transform: translateX(-50%);
    width: 26px;
    height: 26px;
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 0;
    border-radius: 50%;
    border: 1.5px solid var(--text-strong);
    background: var(--bg);
    color: var(--text-strong);
    cursor: pointer;
    pointer-events: auto;
  }
  .lock.locked {
    background: var(--text-strong);
    color: var(--bg);
  }
  .lock:focus-visible {
    outline: 2px solid var(--blue);
    outline-offset: 2px;
  }
  .dragging .handle {
    transform: translate(-50%, -50%) scale(1.1);
  }
</style>
