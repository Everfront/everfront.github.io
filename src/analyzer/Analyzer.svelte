<script lang="ts">
  // The portfolio analyzer: weights in, headline numbers and charts out, for one portfolio
  // or up to three side by side (tabs). Results come from the API (see api.ts); sliders
  // only re-slice results already here.
  import { onMount, tick } from "svelte";
  import {
    Api,
    canonicalWeights,
    parseWeights,
    type Backtest,
    type Meta,
    type Retirement,
    type Universe,
    type Weights,
  } from "./api";
  import Chart from "./charts/Chart.svelte";
  import {
    COLORS,
    commonHeatmap,
    drawdownCompareOption,
    drawdownOption,
    heatmapHeight,
    heatmapLegend,
    heatmapOption,
    heatmapRowsHeight,
    rollingCompareOption,
    rollingOption,
    setChartTheme,
    universeOption,
    withdrawalCompareHeight,
    withdrawalCompareOption,
    withdrawalOption,
  } from "./charts/options";
  import CompareTable from "./CompareTable.svelte";
  import { duration, grouped, monthName } from "./format";
  import HeatmapCompare from "./HeatmapCompare.svelte";
  import Headline from "./Headline.svelte";
  import { shownTheme, THEME_EVENT, type Theme } from "../theme";
  import WeightGrid from "./WeightGrid.svelte";

  let { apiBase }: { apiBase: string } = $props();

  const DEFAULT_WEIGHTS = "crisil_10y_gilt:40,nifty50_tri:60";
  const DEBOUNCE_MS = 150;
  const LETTERS = ["A", "B", "C"];
  const MAX_PORTFOLIOS = LETTERS.length;
  const NAME_LENGTH = 32;

  // A portfolio: its slot (0-2) gives its letter, its default name and its colours in every
  // chart, and stays when another portfolio is removed.
  interface Entry {
    slot: number;
    name: string;
    named: boolean; // the visitor named it (a preset then doesn't rename it)
    weights: Weights;
  }
  const defaultName = (slot: number) => `Portfolio ${LETTERS[slot]}`;
  // URL keys: the first portfolio's weights are `w` (as before there were several), the
  // others' `wB` and `wC`; names, when edited, `nA`, `nB`, `nC`
  const weightsKey = (slot: number) => (slot === 0 ? "w" : `w${LETTERS[slot]}`);
  const nameKey = (slot: number) => `n${LETTERS[slot]}`;

  // the API's address is fixed when the page is built, so reading it once is right
  // svelte-ignore state_referenced_locally
  const api = new Api(apiBase);
  let meta = $state<Meta | null>(null);
  let loadError = $state<string | null>(null);
  let entries = $state<Entry[]>([]);
  let active = $state(0); // index into entries of the portfolio being edited
  // results by slot, with the request each answers (see `requests`)
  let backtests = $state<Record<number, { request: string; result: Backtest }>>({});
  let retirements = $state<Record<number, { request: string; result: Retirement }>>({});
  let error = $state<string | null>(null);
  let real = $state(true); // real returns (after inflation) or nominal; retirements are always real
  let rollingYears = $state(10);
  // windows this long or longer share one y scale on the rolling returns chart
  let fixedFrom = $state(10);

  function isValid(weights: Weights): boolean {
    const total = Object.values(weights).reduce((sum, w) => sum + (w || 0), 0);
    const held = Object.values(weights).filter((w) => w > 0).length;
    return meta !== null && total === 100 && held >= 1 && held <= meta.max_assets;
  }

  // Portfolios compared are measured over the months they all have: from the latest start to
  // the earliest end of the assets of every complete portfolio. The API narrows each
  // portfolio's history to it (and also needs inflation data for real returns and
  // retirements, so periods it can't narrow it leaves as they are).
  const assetSpan = $derived(
    Object.fromEntries((meta?.categories ?? []).flatMap((c) => c.assets.map((a) => [a.id, a]))),
  );
  const spanOf = (weights: Weights) => {
    const held = Object.keys(weights).filter((id) => weights[id] > 0 && assetSpan[id]);
    return {
      start: held.map((id) => assetSpan[id].start).sort().at(-1) ?? "",
      end: held.map((id) => assetSpan[id].end).sort()[0] ?? "",
    };
  };
  const shared = $derived.by(() => {
    const spans = entries.filter((e) => isValid(e.weights)).map((e) => spanOf(e.weights));
    if (spans.length < 2) return null;
    return { start: spans.map((s) => s.start).sort().at(-1)!, end: spans.map((s) => s.end).sort()[0] };
  });

  // what each portfolio asks of the API (its weights and period only, not its results);
  // `key` names the request, so a result can be matched to it
  const requests = $derived(
    entries.map((e) => {
      const canonical = canonicalWeights(e.weights);
      const own = spanOf(e.weights);
      const period = {
        from: shared && shared.start > own.start ? shared.start : undefined,
        to: shared && shared.end < own.end ? shared.end : undefined,
      };
      return {
        slot: e.slot,
        canonical,
        period,
        key: `${canonical}|${period.from ?? ""}|${period.to ?? ""}`,
        valid: isValid(e.weights),
      };
    }),
  );

  // each portfolio with its results and their state
  const portfolios = $derived(
    entries.map((e, i) => {
      const { canonical, key } = requests[i];
      const backtest = backtests[e.slot]?.result ?? null;
      const retirement = retirements[e.slot]?.result ?? null;
      return {
        slot: e.slot,
        name: e.name,
        weights: e.weights,
        canonical,
        valid: requests[i].valid,
        backtest,
        retirement,
        backtestStale: backtests[e.slot]?.request !== `${key}|${real}`,
        retirementStale: retirements[e.slot]?.request !== key,
      };
    }),
  );
  type Portfolio = (typeof portfolios)[number];
  // the portfolios with results to show, in tab order
  const withBacktest = $derived(portfolios.filter((p): p is Portfolio & { backtest: Backtest } => p.backtest !== null));
  const withRetirement = $derived(portfolios.filter((p): p is Portfolio & { retirement: Retirement } => p.retirement !== null));
  const several = $derived(entries.length > 1);
  // the names of complete portfolios with the same weights, in groups of two or more, in tab order
  const duplicates = $derived.by(() => {
    const groups = new Map<string, string[]>();
    for (const p of portfolios) {
      if (!p.valid) continue;
      groups.set(p.canonical, [...(groups.get(p.canonical) ?? []), p.name]);
    }
    return [...groups.values()].filter((names) => names.length > 1);
  });
  const current = $derived(portfolios[active] ?? null);
  const backtestStale = $derived(withBacktest.some((p) => p.backtestStale));
  const retirementStale = $derived(withRetirement.some((p) => p.retirementStale));
  // the backtests' kind of return, for labels: "real" or "nominal"
  const kind = $derived(withBacktest[0]?.backtest.inflation_adjusted === false ? "nominal" : "real");
  const Kind = $derived(kind === "real" ? "Real" : "Nominal");

  // the charts' colours follow the page's theme: options are rebuilt when it changes
  let theme = $state<Theme>("dark");
  onMount(() => {
    const follow = () => {
      const shown = shownTheme();
      setChartTheme(shown);
      theme = shown;
    };
    follow();
    window.addEventListener(THEME_EVENT, follow);
    return () => window.removeEventListener(THEME_EVENT, follow);
  });
  // the colours for HTML keys, in the current theme
  const palette = $derived(theme && [...COLORS.series]);

  onMount(() => {
    const hash = new URLSearchParams(location.hash.slice(1));
    real = hash.get("returns") !== "nominal";
    api
      .meta()
      .then((m) => {
        const known = new Set(m.categories.flatMap((c) => c.assets.map((a) => a.id)));
        const parse = (text: string) => Object.fromEntries(Object.entries(parseWeights(text)).filter(([id]) => known.has(id)));
        const restored = LETTERS.flatMap((_, slot) =>
          hash.has(weightsKey(slot))
            ? [
                {
                  slot,
                  name: (hash.get(nameKey(slot)) ?? "").slice(0, NAME_LENGTH) || defaultName(slot),
                  named: hash.has(nameKey(slot)),
                  weights: parse(hash.get(weightsKey(slot))!),
                },
              ]
            : [],
        );
        entries = restored.length ? restored : [{ slot: 0, name: defaultName(0), named: false, weights: parse(DEFAULT_WEIGHTS) }];
        meta = m;
      })
      .catch((e: Error) => (loadError = e.message));
  });

  // the portfolios (and nominal returns, if chosen) are in the URL, so they can be shared
  $effect(() => {
    if (!meta) return;
    const parts: string[] = [];
    for (const e of entries) {
      const canonical = canonicalWeights(e.weights);
      if (canonical || e.slot > 0 || several) parts.push(`${weightsKey(e.slot)}=${canonical}`);
      if (e.name !== defaultName(e.slot)) parts.push(`${nameKey(e.slot)}=${encodeURIComponent(e.name)}`);
    }
    if (!real) parts.push("returns=nominal");
    history.replaceState(null, "", parts.length ? `#${parts.join("&")}` : location.pathname);
  });

  // fetch the results shortly after the weights stop changing; a response to a request
  // that has since changed is dropped (the server still caches it)
  const requestKey = $derived(requests.map((r) => `${r.slot}:${r.valid ? r.key : ""}`).join("/") + `/${real}`);
  $effect(() => {
    void requestKey;
    const wanted = requests.filter((r) => r.valid);
    const requestedReal = real;
    const stillWanted = (slot: number, key: string) => requests.some((r) => r.slot === slot && r.key === key);
    const timer = setTimeout(() => {
      error = null;
      for (const { slot, canonical, period, key } of wanted) {
        api
          .backtest(canonical, requestedReal, period)
          .then((result) => {
            if (stillWanted(slot, key) && requestedReal === real) backtests[slot] = { request: `${key}|${requestedReal}`, result };
          })
          .catch((e: Error) => (error = e.message));
        api
          .retirement(canonical, period)
          .then((result) => {
            if (stillWanted(slot, key)) retirements[slot] = { request: key, result };
          })
          .catch((e: Error) => (error = e.message));
      }
    }, DEBOUNCE_MS);
    return () => clearTimeout(timer);
  });

  // ---- tabs

  let editing = $state<number | null>(null); // the slot whose name is being edited

  function addPortfolio() {
    if (entries.length >= MAX_PORTFOLIOS) return;
    const slot = [0, 1, 2].find((s) => !entries.some((e) => e.slot === s))!;
    entries.push({ slot, name: defaultName(slot), named: false, weights: {} });
    active = entries.length - 1;
  }

  function removePortfolio(index: number) {
    const [removed] = entries.splice(index, 1);
    delete backtests[removed.slot];
    delete retirements[removed.slot];
    if (active >= entries.length || active > index) active = Math.max(0, active - 1);
  }

  async function startEditing(slot: number) {
    editing = slot;
    await tick();
    const input = document.getElementById(`name-${slot}`) as HTMLInputElement | null;
    input?.focus();
    input?.select();
  }

  function finishEditing(entry: Entry, text: string, keep = true) {
    if (keep) {
      const name = text.trim().slice(0, NAME_LENGTH);
      entry.name = name || defaultName(entry.slot);
      entry.named = name !== "";
    }
    editing = null;
  }

  /** A preset chosen for a portfolio the visitor hasn't named names it. */
  function namePreset(name: string) {
    const entry = entries[active];
    if (entry && !entry.named) entry.name = name;
  }

  /** Arrow keys move between tabs, as in a tab list. */
  function tabKey(event: KeyboardEvent, index: number) {
    const step = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0;
    if (!step) return;
    event.preventDefault();
    active = (index + step + entries.length) % entries.length;
    document.getElementById(`tab-${entries[active].slot}`)?.focus();
  }

  // ---- the charts

  // the charts' width (in steps of 20 pixels, so that resizing rebuilds them only now and
  // then): the rolling returns label fewer years when narrow, and the withdrawal rates' panels
  // stack on a phone
  let measured = $state(720);
  const chartWidth = $derived(Math.max(280, Math.round(measured / 20) * 20));

  const windows = $derived(withBacktest.length ? Math.max(...withBacktest.map((p) => p.backtest.rolling.length)) : 20);
  $effect(() => {
    if (rollingYears > windows) rollingYears = windows;
    if (fixedFrom > windows) fixedFrom = windows;
  });
  // one portfolio's results, or several to compare
  const single = $derived(withBacktest.length === 1 ? withBacktest[0] : null);
  const comparing = $derived(withBacktest.length > 1);
  const comparingRetirement = $derived(withRetirement.length > 1);
  const rolling = $derived(single ? (single.backtest.rolling[Math.min(rollingYears, single.backtest.rolling.length) - 1] ?? null) : null);
  // portfolios without the chosen window (too little history), named under the chart
  const tooShort = $derived(comparing ? withBacktest.filter((p) => p.backtest.rolling.length < rollingYears).map((p) => p.name) : []);

  // the heatmap: one portfolio's, or several on the grid they share (see HeatmapCompare)
  const grid = $derived(comparing ? commonHeatmap(withBacktest.map((p) => p.backtest.heatmap)) : null);
  const heatmap = $derived(theme && single ? heatmapOption(single.backtest.heatmap, single.backtest.inflation_adjusted) : null);
  const heatHeight = $derived(single ? heatmapHeight(single.backtest.heatmap) : heatmapRowsHeight(grid?.starts.length ?? 0));
  const legend = $derived(heatmapLegend(kind === "real"));
  const underwater = $derived(
    theme && meta && withBacktest.length
      ? single
        ? drawdownOption(single.backtest.drawdowns, meta.crises, chartWidth)
        : drawdownCompareOption(
            withBacktest.map((p) => ({ slot: p.slot, name: p.name, drawdowns: p.backtest.drawdowns })),
            meta.crises,
            chartWidth,
          )
      : null,
  );
  const rollingChart = $derived(
    theme && single && rolling
      ? rollingOption(single.backtest.rolling, rolling, fixedFrom, chartWidth)
      : theme && comparing
        ? rollingCompareOption(
            withBacktest.map((p) => ({ slot: p.slot, name: p.name, all: p.backtest.rolling })),
            rollingYears,
            fixedFrom,
            chartWidth,
          )
        : null,
  );
  const withdrawalChart = $derived(
    theme && withRetirement.length
      ? comparingRetirement
        ? withdrawalCompareOption(
            withRetirement.map((p) => ({ slot: p.slot, name: p.name, retirement: p.retirement })),
            chartWidth,
          )
        : withdrawalOption(withRetirement[0].retirement)
      : null,
  );

  // The universe's clouds: fetched once the section is near the screen (they're the
  // largest response), real or nominal as chosen.
  let universe = $state<Universe | null>(null);
  let universeSection = $state<HTMLElement | null>(null);
  let universeNear = $state(false);
  $effect(() => {
    if (!universeSection || universeNear) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) universeNear = true;
      },
      { rootMargin: "600px 0px" },
    );
    observer.observe(universeSection);
    return () => observer.disconnect();
  });
  $effect(() => {
    if (!meta?.universe || !universeNear) return;
    const requestedReal = real;
    api
      .universe(requestedReal)
      .then((u) => {
        if (requestedReal === real) universe = u;
      })
      .catch((e: Error) => (error = e.message));
  });
  const assetNames = $derived(
    Object.fromEntries((meta?.categories ?? []).flatMap((c) => c.assets.map((a) => [a.id, a.name]))),
  );
  // each portfolio's held assets whose history starts too late for the universe
  const outside = $derived(
    meta?.universe
      ? withBacktest
          .map((p) => ({
            name: p.name,
            assets: Object.keys(p.weights)
              .filter((id) => p.weights[id] > 0 && !meta!.universe!.assets.includes(id))
              .map((id) => assetNames[id] ?? id),
          }))
          .filter((p) => p.assets.length)
      : [],
  );
  const universeKind = $derived(universe?.inflation_adjusted === false ? "nominal" : "real");
  const universeStale = $derived(backtestStale || (universe !== null && universe.inflation_adjusted !== real));
  // each portfolio's point, from a backtest of the same kind as the clouds
  const placed = $derived(
    withBacktest.map((p) => ({
      slot: p.slot,
      name: p.name,
      weights: p.weights,
      point: universe && p.backtest.inflation_adjusted === universe.inflation_adjusted ? p.backtest.universe : null,
    })),
  );
  // portfolios of more than one asset, whose assets are marked
  const multiAsset = $derived(withBacktest.filter((p) => Object.values(p.weights).filter((w) => w > 0).length > 1));
  const stdChart = $derived(theme && universe ? universeOption(universe.charts.std_cagr, placed, assetNames, universeKind) : null);
  const ulcerChart = $derived(
    theme && universe ? universeOption(universe.charts.ulcer_baseline15, placed, assetNames, universeKind) : null,
  );

  /**
   * A key's entries on one line if they all fit, else one per line (an action): checked
   * when its width changes (a phone rotated, a window resized) and when its entries do
   * (portfolios added, removed or renamed).
   */
  function stackWhenWrapped(node: HTMLElement) {
    let width = -1;
    const check = () => {
      node.classList.remove("stacked");
      const items = [...node.children] as HTMLElement[];
      node.classList.toggle("stacked", items.some((item) => item.offsetTop !== items[0].offsetTop));
    };
    // only a new width: stacking changes the height, which mustn't set off another check
    const resized = new ResizeObserver(() => {
      if (node.clientWidth !== width) {
        width = node.clientWidth;
        check();
      }
    });
    const changed = new MutationObserver(check);
    resized.observe(node);
    changed.observe(node, { childList: true, subtree: true, characterData: true });
    return {
      destroy() {
        resized.disconnect();
        changed.disconnect();
      },
    };
  }

  /** "A, B and C" */
  function listed(names: string[]): string {
    return names.length < 2 ? (names[0] ?? "") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
  }
</script>

{#snippet tabs()}
  <div class="tabs" role="tablist" aria-label="Portfolios">
    {#each entries as entry, i (entry.slot)}
      <div class="tab" class:active={i === active}>
        {#if editing === entry.slot}
          <input
            id="name-{entry.slot}"
            class="rename"
            value={entry.name}
            maxlength={NAME_LENGTH}
            aria-label="Name of {entry.name}"
            onkeydown={(e) => {
              if (e.key === "Enter") finishEditing(entry, e.currentTarget.value);
              if (e.key === "Escape") finishEditing(entry, "", false);
            }}
            onblur={(e) => finishEditing(entry, e.currentTarget.value)}
          />
        {:else}
          <button
            id="tab-{entry.slot}"
            type="button"
            role="tab"
            class="name"
            aria-selected={i === active}
            tabindex={i === active ? 0 : -1}
            title={i === active ? "Double-click to rename" : undefined}
            onclick={() => (active = i)}
            ondblclick={() => startEditing(entry.slot)}
            onkeydown={(e) => tabKey(e, i)}>{entry.name}</button
          >
          {#if i === active}
            <button type="button" class="icon" title="Rename" aria-label="Rename {entry.name}" onclick={() => startEditing(entry.slot)}
              >✎</button
            >
          {/if}
        {/if}
        {#if entries.length > 1 && editing !== entry.slot}
          <button type="button" class="icon" title="Remove" aria-label="Remove {entry.name}" onclick={() => removePortfolio(i)}
            >×</button
          >
        {/if}
      </div>
    {/each}
    {#if entries.length < MAX_PORTFOLIOS}
      <button type="button" class="add" title="Add a portfolio to compare" aria-label="Add a portfolio to compare" onclick={addPortfolio}
        >+</button
      >
    {/if}
  </div>
{/snippet}

{#snippet seriesKey(items: { name: string; color: string }[])}
  <ul class="legend" aria-label="Key">
    {#each items as item (item.name)}
      <li><span class="swatch" style:background={item.color}></span>{item.name}</li>
    {/each}
  </ul>
{/snippet}

{#snippet sameWarning()}
  <!-- portfolios with the same weights: comparing them shows the same results twice -->
  {#each duplicates as names (names.join())}
    <p class="warning" role="status">
      <strong>{listed(names)} {names.length === 2 ? "are the same portfolio" : "are all the same portfolio"}.</strong>
      {names.length === 2 ? "Both have" : "They all have"} the same weights, so their results are identical. Change
      the weights of {names.length === 2 ? "one of them" : "all but one of them"} to compare different portfolios.
    </p>
  {/each}
{/snippet}

{#if loadError}
  <p class="error" role="alert">{loadError}</p>
{:else if !meta}
  <p class="muted">Loading the assets…</p>
{:else}
  {#if entries[active]}
    <WeightGrid {meta} bind:weights={entries[active].weights} header={tabs} notice={sameWarning} onpreset={namePreset} />
  {/if}

  {#if error}
    <p class="error" role="alert">{error}</p>
  {/if}
  {#if current && !current.valid && current.backtest}
    <p class="muted hint">Showing {several ? `${current.name}'s` : "the"} last complete portfolio. Weights must add up to 100%.</p>
  {/if}
  {#if several}
    {@const incomplete = portfolios.filter((p) => !p.valid && !p.backtest).map((p) => p.name)}
    {#if incomplete.length}
      <p class="muted hint">
        Not compared yet: {listed(incomplete)}. Give {incomplete.length === 1 ? "it" : "each"} weights that add up to 100%.
      </p>
    {/if}
  {/if}

  <div class="measure" bind:clientWidth={measured}></div>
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

  {#if withBacktest.length || withRetirement.length}
    {#if several}
      <CompareTable
        {meta}
        columns={portfolios
          .filter((p) => p.backtest || p.retirement)
          .map((p) => ({ ...p, color: palette[p.slot] }))}
      />
    {:else}
      <Headline
        {meta}
        backtest={portfolios[0].backtest}
        retirement={portfolios[0].retirement}
        backtestStale={portfolios[0].backtestStale}
        retirementStale={portfolios[0].retirementStale}
      />
    {/if}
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
      {#if comparing && withBacktest[0].backtest.period}
        {@const period = withBacktest[0].backtest.period}
        The portfolios are compared over the months they all have, {monthName(period.start)} to
        {monthName(period.end)} ({duration(period.months)}), so their numbers can differ from each one's own longer
        history.
      {/if}
      Past returns do not guarantee future ones.
    </p>
  {:else if portfolios.some((p) => p.valid)}
    <p class="muted">Computing…</p>
  {/if}

  {#if withBacktest.length}
    <section aria-labelledby="heatmap-heading">
      <h2 id="heatmap-heading">{Kind} return by start date and holding period</h2>
      <p class="muted caption">
        Each cell is the yearly {kind} return of investing at the start of a quarter and holding for a whole number of
        quarters, from 1 to 15 years.
        {#if grid}
          Each portfolio's heatmap fills the columns between the lines; hover over a cell to see every portfolio's
          return.
        {/if}
      </p>
      <div class="scale" role="img" aria-label="Colour key: from {legend.bands[0].label} (darkest red) to {legend.bands[legend.bands.length - 1].label} (darkest blue), in bands of 1 point">
        <div class="scale-bands">
          {#each legend.bands as band (band.label)}
            <span style:background={band.color} title={band.label}></span>
          {/each}
        </div>
        <div class="scale-ticks" aria-hidden="true">
          {#each legend.ticks as tick (tick.label)}
            <span style:left="{tick.at * 100}%">{tick.label}</span>
          {/each}
        </div>
      </div>
      {#if grid}
        <HeatmapCompare
          {grid}
          portfolios={withBacktest.map((p) => ({ slot: p.slot, name: p.name }))}
          real={kind === "real"}
          stale={backtestStale}
          height={heatHeight}
          {theme}
          label="Heatmaps of {kind} yearly returns by start quarter and holding period, one portfolio's columns beside another's"
        />
      {:else}
        <Chart option={heatmap} height={heatHeight} stale={backtestStale} label="Heatmap of {kind} yearly returns by start quarter and holding period" />
      {/if}
    </section>

    <section aria-labelledby="drawdown-heading">
      <h2 id="drawdown-heading">Drawdowns</h2>
      <p class="muted caption">
        How far {comparing ? "each" : "the"} portfolio's {kind} value was below its previous peak, month by month. Shaded:
        global crises.
      </p>
      {#if comparing}
        {@render seriesKey(withBacktest.map((p) => ({ name: p.name, color: palette[p.slot] })))}
      {/if}
      <Chart option={underwater} height={300} stale={backtestStale} label="Drawdowns of the {comparing ? 'portfolios' : 'portfolio'} over time, with global crises shaded" />
    </section>

    <section aria-labelledby="rolling-heading">
      <h2 id="rolling-heading">Rolling {rollingYears}-year {kind} returns</h2>
      <label class="slider">
        <span>Window: <strong>{rollingYears} year{rollingYears === 1 ? "" : "s"}</strong></span>
        <input type="range" min="1" max={windows} step="1" bind:value={rollingYears} />
      </label>
      <details class="settings">
        <summary>Chart settings</summary>
        <label class="slider">
          <span>Same scale from: <strong>{fixedFrom} year{fixedFrom === 1 ? "" : "s"}</strong></span>
          <input type="range" min="1" max={windows} step="1" bind:value={fixedFrom} />
        </label>
        <p class="muted hint">Windows this long or longer share one y scale; shorter ones each fit their own.</p>
      </details>
      {#if single && rolling}
        <p class="muted caption">
          The yearly {kind} return of all {rolling.box.count} overlapping {rollingYears}-year windows. Right: each
          window, by the month it ends. Left: their spread. The box spans the 25th to 75th percentile with the median
          inside, the whiskers the 5th to 95th, the dots the worst and best. Windows of {fixedFrom} years or more share
          one scale, so you can compare them as you move the slider.
        </p>
      {:else if comparing}
        <p class="muted caption">
          The yearly {kind} return of every overlapping {rollingYears}-year window. Right: each portfolio's windows, by
          the month they end, side by side. Left: their spread, a box each: the box spans the 25th to 75th percentile with the median
          inside, the whiskers the 5th to 95th, the dots the worst and best (hover for the values).
          {#if tooShort.length}
            {listed(tooShort)} {tooShort.length === 1 ? "has" : "have"} too little history for {rollingYears}-year windows.
          {/if}
        </p>
        {@render seriesKey(
          withBacktest.filter((p) => !tooShort.includes(p.name)).map((p) => ({ name: p.name, color: palette[p.slot] })),
        )}
      {/if}
      <Chart option={rollingChart} height={340} stale={backtestStale} label="Rolling {rollingYears}-year {kind} yearly returns: box plots of their spread beside a chart by end month" />
    </section>
  {/if}

  {#if withRetirement.length}
    {@const first = withRetirement[0].retirement}
    <section aria-labelledby="withdrawal-heading">
      <h2 id="withdrawal-heading">Withdrawal rates over {first.years}-year retirements</h2>
      <p class="muted caption">
        {#if comparingRetirement}
          The spread across {first.simulations.toLocaleString("en-IN")} simulated retirements for each portfolio, drawn
          from the months they all have, {monthName(first.history.start)} to {monthName(first.history.end)}
          ({duration(first.history.months)}).
        {:else}
          The spread across {first.simulations.toLocaleString("en-IN")} simulated retirements, drawn from
          {monthName(first.history.start)} to {monthName(first.history.end)} ({duration(first.history.months)}).
        {/if}
        The box spans the 25th to 75th percentile, the whiskers the 5th to 95th; the headline rates are the 5th
        percentiles.
      </p>
      {#if comparingRetirement}
        {@render seriesKey(withRetirement.map((p) => ({ name: p.name, color: palette[p.slot] })))}
      {/if}
      <Chart option={withdrawalChart} height={comparingRetirement ? withdrawalCompareHeight(chartWidth) : 340} stale={retirementStale} label="Box plots of safe and perpetual withdrawal rates" />
    </section>
  {/if}

  {#if meta.universe}
    {@const u = meta.universe}
    <section bind:this={universeSection} aria-labelledby="universe-heading">
      <h2 id="universe-heading">Among {grouped(u.portfolios)} portfolios</h2>
      <p class="muted caption">
        Every portfolio of up to {u.max_assets} of the {u.assets.length} assets with history since 1999, in 10% steps,
        measured over the months they share ({monthName(u.period.start)} to {monthName(u.period.end)}) with the same
        taxes and costs. Gray shows where the portfolios lie, darker where there are more. The line is the frontier:
        no portfolio has a higher return for the same or less risk. Hover over a mark to see what it is.
      </p>
      <ul class="legend" aria-label="Key" use:stackWhenWrapped>
        <li><span class="swatch cloud"></span>Portfolios</li>
        <li><span class="dot asset"></span>Each asset on its own</li>
        {#each withBacktest as p (p.slot)}
          <li>
            <span class="dot diamond" style:background={palette[comparing ? p.slot : 0]}></span>
            {#if multiAsset.some((q) => q.slot === p.slot)}<span class="dot held" style:background={palette[comparing ? p.slot : 0]}></span>{/if}
            {comparing ? p.name : "Your portfolio"}{#if multiAsset.some((q) => q.slot === p.slot)}&nbsp;and its assets{/if}
          </li>
        {/each}
        <li><span class="line"></span>Frontier</li>
      </ul>
      {#if outside.length}
        <p class="muted note">
          {#if comparing}
            Not shown: {#each outside as p, k (p.name)}{k ? "; " : ""}{p.name} ({listed(p.assets)}
              {p.assets.length === 1 ? "has" : "have"} no history from 1999){/each}.
          {:else}
            Your portfolio isn't shown: {listed(outside[0].assets)}
            {outside[0].assets.length === 1 ? "has" : "have"} no history from 1999.
          {/if}
        </p>
      {/if}
      {#if outside.length < withBacktest.length}
        <p class="muted note">
          {comparing ? "Portfolios are" : "Your portfolio is"} measured over the same months as the others, so {comparing
            ? "their"
            : "its"} numbers can differ from those above.
          {#if multiAsset.length > 1}An asset held by more than one portfolio has a ring for each.{/if}
          Hover over a portfolio or one of its assets to pick them out.
        </p>
      {/if}

      <h3>{universeKind === "real" ? "Real" : "Nominal"} CAGR against standard deviation</h3>
      <Chart option={stdChart} height={380} stale={universeStale} label="Density map of {grouped(u.portfolios)} portfolios' {universeKind} CAGR against standard deviation, with each asset and your portfolios marked" />

      <h3>15-year baseline against ulcer index</h3>
      <p class="muted caption">
        The baseline is the 15th percentile of the {universeKind} CAGRs of every 15-year window: 85% of them did
        better. The ulcer index measures how deep and long the drawdowns were.
      </p>
      <Chart option={ulcerChart} height={380} stale={universeStale} label="Density map of {grouped(u.portfolios)} portfolios' 15-year baseline {universeKind} CAGR against ulcer index, with each asset and your portfolios marked" />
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
  /* see stackWhenWrapped */
  .legend:global(.stacked) {
    flex-direction: column;
  }
  .legend li {
    display: flex;
    align-items: center;
    gap: 0.35rem;
  }
  .scale {
    max-width: 36rem;
    margin: 0 0 0.75rem;
  }
  .scale-bands {
    display: flex;
    height: 12px;
    gap: 1px;
  }
  .scale-bands span {
    flex: 1;
  }
  .scale-bands span:first-child {
    border-radius: 2px 0 0 2px;
  }
  .scale-bands span:last-child {
    border-radius: 0 2px 2px 0;
  }
  .scale-ticks {
    position: relative;
    height: 1.2em;
    margin-top: 2px;
    font-size: 0.8rem;
    color: var(--text-muted);
  }
  .scale-ticks span {
    position: absolute;
    transform: translateX(-50%);
    white-space: nowrap;
  }
  .swatch {
    width: 14px;
    height: 10px;
    border-radius: 2px;
  }
  .swatch.cloud {
    background: linear-gradient(
      90deg,
      color-mix(in srgb, var(--cloud) 20%, transparent),
      color-mix(in srgb, var(--cloud) 95%, transparent)
    );
  }
  .dot {
    width: 9px;
    height: 9px;
  }
  .dot.asset {
    border-radius: 50%;
    border: 1.5px solid var(--text-strong);
  }
  .dot.held {
    border-radius: 50%;
  }
  .dot.diamond {
    width: 10px;
    height: 10px;
    background: var(--blue);
    transform: rotate(45deg) scale(0.85);
  }
  .line {
    width: 16px;
    height: 0;
    border-top: 1.5px solid var(--text-strong);
  }
  h3 {
    margin: 1.75rem 0 0.25rem;
    font-size: 1.05rem;
  }
  .note {
    margin: 0 0 0.5rem;
    font-size: 0.9rem;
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
  .settings {
    margin: 0 0 0.5rem;
    font-size: 0.9rem;
  }
  .settings summary {
    width: fit-content;
    color: var(--text-muted);
    cursor: pointer;
  }
  .settings summary:hover {
    color: var(--text);
  }
  .settings[open] summary {
    margin-bottom: 0.25rem;
  }
  .settings .hint {
    margin: 0;
    font-size: 0.85rem;
  }
  .tabs {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.4rem;
  }
  .tab {
    display: flex;
    align-items: center;
    border: 1px solid var(--line);
    border-radius: var(--radius);
    background: var(--bg-alt);
  }
  .tab.active {
    border-color: var(--blue);
    background: var(--bg);
  }
  .tabs button {
    font: inherit;
    color: var(--text);
    background: none;
    border: none;
    cursor: pointer;
  }
  .tab .name {
    padding: 0.3rem 0.6rem;
    font-size: 1rem;
    font-weight: 600;
    max-width: 16rem;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .tab.active .name {
    color: var(--text-strong);
  }
  .tab .icon {
    padding: 0.3rem 0.45rem 0.3rem 0;
    color: var(--text-muted);
    font-size: 0.9rem;
  }
  .tabs button:hover {
    color: var(--text-strong);
  }
  .rename {
    width: 12rem;
    margin: 0.15rem;
    font: inherit;
    font-weight: 600;
    color: var(--text-strong);
    background: var(--bg-alt);
    border: 1px solid var(--blue);
    border-radius: 6px;
    padding: 0.15rem 0.45rem;
  }
  .tabs .add {
    width: 2rem;
    height: 2rem;
    font-size: 1.25rem;
    line-height: 1;
    border: 1px dashed var(--gray);
    border-radius: var(--radius);
    color: var(--text-muted);
  }
  .measure {
    height: 0;
  }
</style>
