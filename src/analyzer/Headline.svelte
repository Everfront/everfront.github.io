<script lang="ts">
  // The headline numbers, in four groups: returns, drawdowns, risk and retirement.
  import type { Backtest, Meta, Retirement } from "./api";
  import { duration, monthName, pct, ratio } from "./format";

  let {
    meta,
    backtest,
    retirement,
    backtestStale,
    retirementStale,
  }: {
    meta: Meta;
    backtest: Backtest | null;
    retirement: Retirement | null;
    backtestStale: boolean;
    retirementStale: boolean;
  } = $props();

  const s = $derived(meta.settings);
  const h = $derived(backtest?.headline);
  // the backtest's kind of return; retirements are always real
  const kind = $derived(backtest?.inflation_adjusted === false ? "nominal" : "real");
</script>

<section class="headline" aria-label="Summary">
  <div class="group" class:stale={backtestStale}>
    <h3>Returns <span>{kind}, a year</span></h3>
    <div class="tile">
      <span class="label">Full period</span>
      <span class="value">{pct(h?.cagr)}</span>
      <span class="note">{backtest ? `${monthName(backtest.period.start)} to ${monthName(backtest.period.end)}` : ""}</span>
    </div>
    <div class="tile">
      <span class="label">Baseline {s.baseline_years}-year</span>
      <span class="value">{pct(h?.baseline)}</span>
      <span class="note">
        {h && h.baseline == null
          ? `needs ${s.baseline_years} years of history`
          : `${100 - s.baseline_percentile}% of ${s.baseline_years}-year windows did better`}
      </span>
    </div>
  </div>

  <div class="group" class:stale={backtestStale}>
    <h3>Drawdowns <span>of {kind} value</span></h3>
    <div class="tile">
      <span class="label">Deepest</span>
      <span class="value">{pct(h?.max_drawdown.depth)}</span>
      <span class="note">
        {#if h?.max_drawdown.peak}
          {monthName(h.max_drawdown.peak)} to {monthName(h.max_drawdown.trough)}, {h.max_drawdown.recovery
            ? `recovered ${monthName(h.max_drawdown.recovery)}`
            : "not yet recovered"}
        {/if}
      </span>
    </div>
    <div class="tile">
      <span class="label">Longest</span>
      <span class="value">{h ? duration(h.longest_drawdown.months) : "–"}</span>
      <span class="note">
        {#if h?.longest_drawdown.peak}
          {h.longest_drawdown.recovery
            ? `${monthName(h.longest_drawdown.peak)} to ${monthName(h.longest_drawdown.recovery)}`
            : `from ${monthName(h.longest_drawdown.peak)}, not yet recovered`}
        {/if}
      </span>
    </div>
    <div class="tile">
      <span class="label">Ulcer index</span>
      <span class="value">{pct(h?.ulcer_index)}</span>
      <span class="note">depth and length of {kind} drawdowns together</span>
    </div>
  </div>

  <div class="group" class:stale={backtestStale}>
    <h3>Risk <span>{kind}, monthly, annualized</span></h3>
    <div class="tile">
      <span class="label">Standard deviation</span>
      <span class="value">{pct(h?.standard_deviation)}</span>
    </div>
    <div class="tile">
      <span class="label">Sharpe ratio</span>
      <span class="value">{ratio(h?.sharpe_ratio)}</span>
      <span class="note">return above a liquid fund per unit of volatility</span>
    </div>
    <div class="tile">
      <span class="label">Sortino ratio</span>
      <span class="value">{ratio(h?.sortino_ratio)}</span>
      <span class="note">like Sharpe, but counting only the falls</span>
    </div>
  </div>

  <div class="group" class:stale={retirementStale}>
    <h3>Retirement <span>{s.retirement_years} years</span></h3>
    <div class="tile">
      <span class="label">Safe withdrawal rate</span>
      <span class="value">{pct(retirement?.safe, 1)}</span>
      <span class="note">lasts the whole retirement in {100 - s.reported_percentile}% of simulations</span>
    </div>
    <div class="tile">
      <span class="label">Perpetual withdrawal rate</span>
      <span class="value">{pct(retirement?.perpetual, 1)}</span>
      <span class="note">keeps the real value of the portfolio in {100 - s.reported_percentile}% of simulations</span>
    </div>
  </div>
</section>

<style>
  .headline {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(250px, 1fr));
    gap: 1rem;
    margin: 1.5rem 0;
  }
  .group {
    border: 1px solid var(--line);
    border-radius: var(--radius);
    padding: 0.75rem 1rem 0.9rem;
    transition: opacity 150ms;
  }
  .stale {
    opacity: 0.45;
  }
  h3 {
    margin: 0 0 0.5rem;
    font-size: 0.95rem;
  }
  h3 span {
    font-weight: 400;
    color: var(--text-muted);
    font-size: 0.8rem;
    margin-left: 0.25rem;
  }
  .tile {
    display: grid;
    grid-template-columns: 1fr auto;
    align-items: baseline;
    column-gap: 0.75rem;
    padding: 0.35rem 0;
    border-top: 1px solid var(--bg-alt);
  }
  .tile:first-of-type {
    border-top: none;
  }
  .label {
    font-size: 0.9rem;
  }
  .value {
    color: var(--text-strong);
    font-size: 1.35rem;
    font-weight: 600;
    text-align: right;
  }
  .note {
    grid-column: 1 / -1;
    font-size: 0.75rem;
    color: var(--text-muted);
    line-height: 1.35;
  }
  .note:empty {
    display: none;
  }
</style>
