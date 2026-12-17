<script module lang="ts">
  import type { Backtest, Retirement } from "./api";

  export interface Column {
    slot: number;
    name: string;
    color: string; // the portfolio's series colour, as in the charts
    backtest: Backtest | null;
    retirement: Retirement | null;
    backtestStale: boolean;
    retirementStale: boolean;
  }
</script>

<script lang="ts">
  // The headline numbers of two or three portfolios side by side: a row per measure, a
  // column per portfolio, all measured over the months they share.
  import type { Meta } from "./api";
  import { duration, monthName, pct, ratio } from "./format";

  let { meta, columns }: { meta: Meta; columns: Column[] } = $props();

  const s = $derived(meta.settings);
  const kind = $derived(columns.find((c) => c.backtest)?.backtest?.inflation_adjusted === false ? "nominal" : "real");

  // the period they share, named under "Full period"
  const period = $derived(columns.find((c) => c.backtest)?.backtest?.period ?? null);

  type Row = { label: string; note?: string; retirement?: boolean; value: (c: Column) => string; sub?: (c: Column) => string };
  const groups = $derived<{ title: string; rows: Row[] }[]>([
    {
      title: `Returns (${kind}, a year)`,
      rows: [
        {
          label: "Full period",
          note: period ? `${monthName(period.start)} to ${monthName(period.end)}` : undefined,
          value: (c) => pct(c.backtest?.headline.cagr),
        },
        {
          label: `Baseline ${s.baseline_years}-year`,
          note: `${100 - s.baseline_percentile}% of ${s.baseline_years}-year windows did better`,
          value: (c) => pct(c.backtest?.headline.baseline),
          sub: (c) => (c.backtest && c.backtest.headline.baseline == null ? `needs ${s.baseline_years} years` : ""),
        },
      ],
    },
    {
      title: `Drawdowns (of ${kind} value)`,
      rows: [
        {
          label: "Deepest",
          value: (c) => pct(c.backtest?.headline.max_drawdown.depth),
          sub: (c) => {
            const d = c.backtest?.headline.max_drawdown;
            return d?.peak ? `${monthName(d.peak)} to ${monthName(d.trough)}` : "";
          },
        },
        {
          label: "Longest",
          value: (c) => (c.backtest ? duration(c.backtest.headline.longest_drawdown.months) : "–"),
          sub: (c) => {
            const d = c.backtest?.headline.longest_drawdown;
            if (!d?.peak) return "";
            return d.recovery ? `${monthName(d.peak)} to ${monthName(d.recovery)}` : `from ${monthName(d.peak)}, not recovered`;
          },
        },
        {
          label: "Ulcer index",
          note: `depth and length of ${kind} drawdowns together`,
          value: (c) => pct(c.backtest?.headline.ulcer_index),
        },
      ],
    },
    {
      title: `Risk (${kind}, monthly, annualized)`,
      rows: [
        { label: "Standard deviation", value: (c) => pct(c.backtest?.headline.standard_deviation) },
        {
          label: "Sharpe ratio",
          note: "return above a liquid fund per unit of volatility",
          value: (c) => ratio(c.backtest?.headline.sharpe_ratio),
        },
        {
          label: "Sortino ratio",
          note: "like Sharpe, but counting only the falls",
          value: (c) => ratio(c.backtest?.headline.sortino_ratio),
        },
      ],
    },
    {
      title: `Retirement (${s.retirement_years} years)`,
      rows: [
        {
          label: "Safe withdrawal rate",
          note: `lasts the whole retirement in ${100 - s.reported_percentile}% of simulations`,
          retirement: true,
          value: (c) => pct(c.retirement?.safe, 1),
        },
        {
          label: "Perpetual withdrawal rate",
          note: `keeps the real value in ${100 - s.reported_percentile}% of simulations`,
          retirement: true,
          value: (c) => pct(c.retirement?.perpetual, 1),
        },
      ],
    },
  ]);
</script>

<div class="wrap">
  <table aria-label="The portfolios' headline numbers side by side">
    <thead>
      <tr>
        <th scope="col"><span class="sr">Measure</span></th>
        {#each columns as c (c.slot)}
          <th scope="col" class="name"><span class="swatch" style:background={c.color}></span>{c.name}</th>
        {/each}
      </tr>
    </thead>
    {#each groups as group (group.title)}
      <tbody>
        <tr class="group">
          <th scope="rowgroup" colspan={columns.length + 1}>{group.title}</th>
        </tr>
        {#each group.rows as row (row.label)}
          <tr>
            <th scope="row">
              {row.label}
              {#if row.note}<span class="note">{row.note}</span>{/if}
            </th>
            {#each columns as c (c.slot)}
              <td class:stale={row.retirement ? c.retirementStale : c.backtestStale}>
                <span class="value">{row.value(c)}</span>
                {#if row.sub?.(c)}<span class="note">{row.sub(c)}</span>{/if}
              </td>
            {/each}
          </tr>
        {/each}
      </tbody>
    {/each}
  </table>
</div>

<style>
  .wrap {
    margin: 1.5rem 0;
    overflow-x: auto;
  }
  table {
    width: 100%;
    border-collapse: collapse;
    font-size: 0.9rem;
  }
  th,
  td {
    padding: 0.35rem 0.75rem;
    border-top: 1px solid var(--bg-alt);
    text-align: right;
    vertical-align: top;
  }
  th[scope="row"] {
    text-align: left;
    font-weight: 400;
  }
  thead th {
    border-top: none;
    border-bottom: 1px solid var(--line);
    color: var(--text-strong);
    font-weight: 600;
    white-space: nowrap;
  }
  .group th {
    text-align: left;
    padding-top: 1rem;
    color: var(--text-strong);
    font-weight: 600;
    font-size: 0.95rem;
    border-top: none;
  }
  .value {
    color: var(--text-strong);
    font-size: 1.1rem;
    font-weight: 600;
    font-variant-numeric: tabular-nums;
  }
  .note {
    display: block;
    font-size: 0.75rem;
    color: var(--text-muted);
    line-height: 1.35;
    font-weight: 400;
  }
  .swatch {
    display: inline-block;
    width: 10px;
    height: 10px;
    border-radius: 2px;
    margin-right: 0.4rem;
  }
  .stale {
    opacity: 0.45;
  }
  /* on a phone, three portfolios' columns fit without scrolling */
  @media (max-width: 560px) {
    table {
      font-size: 0.8rem;
    }
    th,
    td {
      padding: 0.3rem 0.3rem;
    }
    thead th {
      white-space: normal;
    }
    .value {
      font-size: 0.95rem;
    }
    .note {
      font-size: 0.7rem;
    }
  }
  .sr {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip: rect(0 0 0 0);
  }
</style>
