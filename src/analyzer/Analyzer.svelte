<script lang="ts">
  // The portfolio analyzer: weights in, headline numbers and charts out. Results come
  // from the API (see api.ts); sliders only re-slice results already here.
  import { onMount } from "svelte";
  import { Api, canonicalWeights, parseWeights, type Backtest, type Meta, type Retirement, type Weights } from "./api";
  import Chart from "./charts/Chart.svelte";
  import {
    drawdownOption,
    heatmapHeight,
    heatmapLegend,
    heatmapOption,
    rollingOption,
    spreadOption,
    withdrawalOption,
  } from "./charts/options";
  import { duration, monthName } from "./format";
  import Headline from "./Headline.svelte";
  import WeightGrid from "./WeightGrid.svelte";

  let { apiBase }: { apiBase: string } = $props();

  const DEFAULT_WEIGHTS = "crisil_10y_gilt:40,nifty50_tri:60";
  const DEBOUNCE_MS = 150;

  // the API's address is fixed when the page is built, so reading it once is right
  // svelte-ignore state_referenced_locally
  const api = new Api(apiBase);
  let meta = $state<Meta | null>(null);
  let loadError = $state<string | null>(null);
  let weights = $state<Weights>({});
  let backtest = $state<Backtest | null>(null);
  let retirement = $state<Retirement | null>(null);
  let error = $state<string | null>(null);
  let real = $state(true); // real returns (after inflation) or nominal; retirements are always real
  let rollingYears = $state(10);
  let spreadYears = $state(10);

  const canonical = $derived(canonicalWeights(weights));
  const total = $derived(Object.values(weights).reduce((sum, w) => sum + (w || 0), 0));
  const held = $derived(Object.values(weights).filter((w) => w > 0).length);
  const valid = $derived(meta !== null && total === 100 && held >= 1 && held <= meta.max_assets);
  const backtestStale = $derived(backtest?.weights !== canonical || backtest?.inflation_adjusted !== real);
  // the backtest's kind of return, for labels: "real" or "nominal"
  const kind = $derived(backtest?.inflation_adjusted === false ? "nominal" : "real");
  const Kind = $derived(kind === "real" ? "Real" : "Nominal");
  const retirementStale = $derived(retirement?.weights !== canonical);

  onMount(() => {
    const hash = new URLSearchParams(location.hash.slice(1));
    const fromHash = hash.get("w");
    real = hash.get("returns") !== "nominal";
    api
      .meta()
      .then((m) => {
        const known = new Set(m.categories.flatMap((c) => c.assets.map((a) => a.id)));
        const parsed = parseWeights(fromHash ?? DEFAULT_WEIGHTS);
        weights = Object.fromEntries(Object.entries(parsed).filter(([id]) => known.has(id)));
        meta = m;
      })
      .catch((e: Error) => (loadError = e.message));
  });

  // the portfolio (and nominal returns, if chosen) is in the URL, so it can be shared
  $effect(() => {
    if (!meta) return;
    const parts = [canonical && `w=${canonical}`, !real && "returns=nominal"].filter(Boolean);
    history.replaceState(null, "", parts.length ? `#${parts.join("&")}` : location.pathname);
  });

  // fetch the results shortly after the weights stop changing; a response for weights
  // that have since changed is dropped (the server still caches it)
  $effect(() => {
    if (!valid) return;
    const requested = canonical;
    const requestedReal = real;
    const timer = setTimeout(() => {
      error = null;
      api
        .backtest(requested, requestedReal)
        .then((r) => {
          if (requested === canonical && requestedReal === real) backtest = r;
        })
        .catch((e: Error) => (error = e.message));
      api
        .retirement(requested)
        .then((r) => {
          if (requested === canonical) retirement = r;
        })
        .catch((e: Error) => (error = e.message));
    }, DEBOUNCE_MS);
    return () => clearTimeout(timer);
  });

  const windows = $derived(backtest?.rolling.length ?? 20);
  $effect(() => {
    if (rollingYears > windows) rollingYears = windows;
    if (spreadYears > windows) spreadYears = windows;
  });
  const rolling = $derived(backtest?.rolling[Math.min(rollingYears, windows) - 1] ?? null);
  const spread = $derived(backtest?.rolling[Math.min(spreadYears, windows) - 1] ?? null);

  const heatmap = $derived(backtest ? heatmapOption(backtest.heatmap, backtest.inflation_adjusted) : null);
  const legend = $derived(heatmapLegend(backtest?.inflation_adjusted ?? true));
  const underwater = $derived(backtest && meta ? drawdownOption(backtest.drawdowns, meta.crises) : null);
  const rollingChart = $derived(rolling ? rollingOption(rolling) : null);
  const spreadChart = $derived(backtest ? spreadOption(backtest.rolling, spreadYears) : null);
  const withdrawalChart = $derived(retirement ? withdrawalOption(retirement) : null);
</script>

{#if loadError}
  <p class="error" role="alert">{loadError}</p>
{:else if !meta}
  <p class="muted">Loading the assets…</p>
{:else}
  <WeightGrid {meta} bind:weights />

  {#if error}
    <p class="error" role="alert">{error}</p>
  {/if}
  {#if !valid && backtest}
    <p class="muted hint">Showing the last complete portfolio. Weights must add up to 100%.</p>
  {/if}

  <fieldset class="mode">
    <legend>Returns</legend>
    <label><input type="radio" name="returns" value={true} bind:group={real} />Real (after inflation)</label>
    <label><input type="radio" name="returns" value={false} bind:group={real} />Nominal</label>
  </fieldset>
  {#if !real}
    <p class="warning" role="note">
      <strong>Nominal returns are not adjusted for inflation.</strong> Part of each year's return only makes up for
      rising prices (about 6% a year in India since 1999), so nominal returns overstate how much more your money can
      buy: a 10% nominal return in a year of 6% inflation is only about 4% real. Use nominal returns to compare with
      fund factsheets, and real returns to plan. Withdrawal rates from the retirement simulations always take inflation
      into account.
    </p>
  {/if}

  {#if backtest || retirement}
    <Headline {meta} {backtest} {retirement} {backtestStale} {retirementStale} />
    <p class="assumptions muted">
      {#if kind === "real"}
        All returns are real (after Indian inflation), in rupees, after fund expense ratios and the capital gains tax
        paid at each annual rebalance ({meta.settings.slab_rate}% slab rate). Drawdowns are measured on the portfolio's
        real value, so they are often deeper and last longer than those of nominal prices in fund factsheets.
      {:else}
        Returns and drawdowns are nominal (not adjusted for inflation), in rupees, after fund expense ratios and the
        capital gains tax paid at each annual rebalance ({meta.settings.slab_rate}% slab rate).
      {/if}
      Withdrawal rates always take inflation into account: retirements withdraw a fixed real amount
      at the start of each year for {meta.settings.retirement_years} years, paying a retiree's full income tax, across
      {meta.settings.retirement_simulations.toLocaleString("en-IN")} sequences of returns drawn from history in blocks.
      Past returns do not guarantee future ones.
    </p>
  {:else if valid}
    <p class="muted">Computing…</p>
  {/if}

  {#if backtest}
    <section aria-labelledby="heatmap-heading">
      <h2 id="heatmap-heading">{Kind} return by start date and holding period</h2>
      <p class="muted caption">
        Each cell is the yearly {kind} return of investing at the start of a quarter and holding for a whole number of
        quarters, from 1 to 15 years.
      </p>
      <ul class="legend" aria-label="Colour key">
        {#each legend as band (band.label)}
          <li><span class="swatch" style:background={band.color}></span>{band.label}</li>
        {/each}
      </ul>
      <Chart option={heatmap} height={heatmapHeight(backtest.heatmap)} stale={backtestStale} label="Heatmap of {kind} yearly returns by start quarter and holding period" />
    </section>

    <section aria-labelledby="drawdown-heading">
      <h2 id="drawdown-heading">Drawdowns</h2>
      <p class="muted caption">
        How far the portfolio's {kind} value was below its previous peak, month by month. Shaded: global crises.
      </p>
      <Chart option={underwater} height={300} stale={backtestStale} label="Drawdowns of the portfolio over time, with global crises shaded" />
    </section>

    <section aria-labelledby="rolling-heading">
      <h2 id="rolling-heading">Rolling {rollingYears}-year {kind} returns</h2>
      <label class="slider">
        <span>Window: <strong>{rollingYears} year{rollingYears === 1 ? "" : "s"}</strong></span>
        <input type="range" min="1" max={windows} step="1" bind:value={rollingYears} />
      </label>
      <p class="muted caption">The yearly {kind} return of every {rollingYears}-year window, by the month it ends.</p>
      <Chart option={rollingChart} height={300} stale={backtestStale} label="Bar chart of rolling {rollingYears}-year {kind} returns by end month" />
    </section>

    <section aria-labelledby="spread-heading">
      <h2 id="spread-heading">Spread of {spreadYears}-year {kind} returns</h2>
      <label class="slider">
        <span>Window: <strong>{spreadYears} year{spreadYears === 1 ? "" : "s"}</strong></span>
        <input type="range" min="1" max={windows} step="1" bind:value={spreadYears} />
      </label>
      {#if spread}
        <p class="muted caption">
          The yearly {kind} returns of all {spread.box.count} overlapping {spreadYears}-year windows. The box spans the
          25th to 75th percentile with the median inside, the whiskers the 5th to 95th, the dots the worst and best.
        </p>
      {/if}
      <Chart option={spreadChart} height={340} stale={backtestStale} label="Box plot of {spreadYears}-year {kind} yearly returns" />
    </section>
  {/if}

  {#if retirement}
    <section aria-labelledby="withdrawal-heading">
      <h2 id="withdrawal-heading">Withdrawal rates over {retirement.years}-year retirements</h2>
      <p class="muted caption">
        The spread across {retirement.simulations.toLocaleString("en-IN")} simulated retirements, drawn from
        {monthName(retirement.history.start)} to {monthName(retirement.history.end)} ({duration(retirement.history.months)}).
        The box spans the 25th to 75th percentile, the whiskers the 5th to 95th; the headline rates are the 5th
        percentiles.
      </p>
      <Chart option={withdrawalChart} height={340} stale={retirementStale} label="Box plots of safe and perpetual withdrawal rates" />
    </section>
  {/if}
{/if}

<style>
  section {
    margin-top: 2.5rem;
  }
  h2 {
    margin-bottom: 0.25rem;
  }
  .caption {
    margin: 0 0 0.75rem;
    font-size: 0.9rem;
  }
  .assumptions {
    font-size: 0.85rem;
    max-width: 75ch;
  }
  .error {
    color: var(--text-strong);
    border-left: 3px solid var(--red);
    padding: 0.5rem 0.75rem;
    background: var(--bg-alt);
  }
  .hint {
    font-size: 0.9rem;
  }
  .mode {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.5rem 1.25rem;
    margin: 1.5rem 0 0;
    padding: 0;
    border: none;
    font-size: 0.9rem;
  }
  .mode legend {
    float: left; /* keeps the legend on the row with the choices */
    margin-right: 0.25rem;
    padding: 0;
    color: var(--text-strong);
    font-weight: 600;
  }
  .mode label {
    display: flex;
    align-items: center;
    gap: 0.4rem;
    cursor: pointer;
  }
  .mode input {
    accent-color: var(--blue);
    margin: 0;
  }
  .warning {
    max-width: 75ch;
    margin: 0.75rem 0 0;
    padding: 0.5rem 0.75rem;
    border-left: 3px solid var(--yellow);
    background: var(--bg-alt);
    font-size: 0.9rem;
  }
  .warning strong {
    color: var(--text-strong);
  }
  .legend {
    display: flex;
    flex-wrap: wrap;
    gap: 0.25rem 0.9rem;
    margin: 0 0 0.5rem;
    padding: 0;
    list-style: none;
    font-size: 0.75rem;
    color: var(--text-muted);
  }
  .legend li {
    display: flex;
    align-items: center;
    gap: 0.35rem;
  }
  .swatch {
    width: 14px;
    height: 10px;
    border-radius: 2px;
  }
  .slider {
    display: flex;
    align-items: center;
    gap: 1rem;
    margin: 0.5rem 0;
    font-size: 0.9rem;
  }
  .slider span {
    min-width: 9.5rem;
  }
  .slider strong {
    color: var(--text-strong);
  }
  .slider input {
    flex: 1;
    max-width: 420px;
    accent-color: var(--blue);
  }
</style>
