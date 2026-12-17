<script lang="ts">
  // The portfolio: a whole-percent weight for each asset, grouped by category.
  import type { Snippet } from "svelte";
  import type { Meta, Weights } from "./api";

  // `header` replaces the "Portfolio" heading (the analyzer puts its portfolio tabs there);
  // `onpreset` is told the name of a preset when one is chosen
  let {
    meta,
    weights = $bindable(),
    header,
    notice,
    onpreset,
  }: {
    meta: Meta;
    weights: Weights;
    header?: Snippet;
    // shown under the bar, above the assets (the analyzer's warning about identical portfolios)
    notice?: Snippet;
    onpreset?: (name: string) => void;
  } = $props();

  const PRESETS: { name: string; weights: Weights }[] = [
    { name: "60/40: NIFTY 50 and gilts", weights: { nifty50_tri: 60, crisil_10y_gilt: 40 } },
    { name: "Global 60/40", weights: { nifty500_tri: 30, msci_world_gross: 30, crisil_10y_gilt: 40 } },
    {
      name: "Four quarters",
      weights: { nifty500_tri: 25, msci_acwi_gross: 25, crisil_10y_gilt: 25, gold_inr: 25 },
    },
  ];

  const known = $derived(new Set(meta.categories.flatMap((c) => c.assets.map((a) => a.id))));
  const presets = $derived(PRESETS.filter((p) => Object.keys(p.weights).every((id) => known.has(id))));
  const total = $derived(Object.values(weights).reduce((sum, w) => sum + (w || 0), 0));
  const held = $derived(Object.values(weights).filter((w) => w > 0).length);

  function set(id: string, text: string) {
    const value = Math.round(Number(text));
    weights[id] = Number.isFinite(value) ? Math.min(100, Math.max(0, value)) : 0;
  }

  function addRest(id: string) {
    weights[id] = Math.min(100, (weights[id] || 0) + (100 - total));
  }
</script>

<section class="grid" aria-label="Portfolio weights">
  <div class="bar">
    {#if header}
      {@render header()}
    {:else}
      <h2>Portfolio</h2>
    {/if}
    <p class="total" class:ok={total === 100} aria-live="polite">
      <strong>{total}%</strong>
      {#if total < 100}
        <span>· {100 - total}% left to allocate</span>
      {:else if total > 100}
        <span>· {total - 100}% too much</span>
      {/if}
      {#if held > meta.max_assets}
        <span>· at most {meta.max_assets} assets</span>
      {/if}
    </p>
    <div class="actions">
      {#each presets as preset (preset.name)}
        <button
          type="button"
          onclick={() => {
            weights = { ...preset.weights };
            onpreset?.(preset.name);
          }}>{preset.name}</button
        >
      {/each}
      <button type="button" onclick={() => (weights = {})}>Clear</button>
    </div>
  </div>
  {@render notice?.()}

  <div class="categories">
    {#each meta.categories as category (category.id)}
      <fieldset>
        <legend>{category.name}</legend>
        {#each category.assets as asset (asset.id)}
          <div class="row" class:held={weights[asset.id] > 0}>
            <label for="w-{asset.id}">
              {asset.name}
              <span class="since">since {asset.start.slice(0, 4)}{asset.currency !== "INR" ? ` · ${asset.currency}` : ""}</span>
            </label>
            {#if total < 100 && total > 0}
              <button
                type="button"
                class="rest"
                title="Add the remaining {100 - total}%"
                aria-label="Add the remaining {100 - total}% to {asset.name}"
                onclick={() => addRest(asset.id)}>+{100 - total}</button
              >
            {/if}
            <input
              id="w-{asset.id}"
              type="number"
              inputmode="numeric"
              min="0"
              max="100"
              step="1"
              placeholder="0"
              value={weights[asset.id] || ""}
              oninput={(e) => set(asset.id, e.currentTarget.value)}
            />
            <span class="unit" aria-hidden="true">%</span>
          </div>
        {/each}
      </fieldset>
    {/each}
  </div>
</section>

<style>
  .bar {
    position: sticky;
    top: 0;
    z-index: 2;
    background: var(--bg);
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    gap: 0.5rem 1.25rem;
    padding: 0.75rem 0;
    border-bottom: 1px solid var(--line);
  }
  h2 {
    margin: 0;
  }
  .total {
    margin: 0;
    color: var(--yellow);
  }
  .total strong {
    font-size: 1.15rem;
  }
  .total.ok {
    color: var(--text-strong);
  }
  .actions {
    display: flex;
    flex-wrap: wrap;
    gap: 0.5rem;
    margin-left: auto;
  }
  button {
    font: inherit;
    font-size: 0.85rem;
    color: var(--text);
    background: var(--bg-alt);
    border: 1px solid var(--line);
    border-radius: 999px;
    padding: 0.2rem 0.75rem;
    cursor: pointer;
  }
  button:hover {
    color: var(--text-strong);
    border-color: var(--gray);
  }
  /* Columns of categories, each box under the one before (as many 330-pixel columns as fit;
     one on a phone), the columns balanced in height: boxes of 1 to 10 assets don't leave the
     gaps a grid's rows would, where each box is as tall as the tallest beside it. */
  .categories {
    columns: 330px;
    column-gap: 1rem;
    margin-top: 1rem;
  }
  fieldset {
    border: 1px solid var(--line);
    border-radius: var(--radius);
    padding: 0.5rem 0.9rem 0.75rem;
    margin: 0 0 1rem;
    break-inside: avoid; /* a category is never split between columns */
  }
  legend {
    color: var(--text-strong);
    font-weight: 600;
    padding: 0 0.35rem;
  }
  .row {
    display: flex;
    align-items: center;
    gap: 0.4rem;
    padding: 0.2rem 0;
  }
  .row label {
    flex: 1;
    font-size: 0.9rem;
    line-height: 1.3;
  }
  .row.held label {
    color: var(--text-strong);
  }
  .since {
    display: block;
    font-size: 0.75rem;
    color: var(--text-muted);
  }
  .rest {
    padding: 0.05rem 0.45rem;
    font-size: 0.75rem;
    opacity: 0;
  }
  .row:hover .rest,
  .row:focus-within .rest,
  .rest:focus-visible {
    opacity: 1;
  }
  input {
    width: 4.2rem;
    font: inherit;
    font-variant-numeric: tabular-nums;
    text-align: right;
    color: var(--text-strong);
    background: var(--bg-alt);
    border: 1px solid var(--line);
    border-radius: 6px;
    padding: 0.2rem 0.4rem;
  }
  .row.held input {
    border-color: var(--blue);
  }
  .unit {
    color: var(--text-muted);
    font-size: 0.85rem;
  }
  @media (hover: none) {
    .rest {
      opacity: 1;
    }
  }
</style>
