// Client of the PortfolioAnalyzer API (PortfolioAnalyzer/src/portfolio_analyzer/api.py).
// Results depend only on the API's `version`, the endpoint, the weights and the period, so each
// is fetched once per page view and kept in memory.

export type Weights = Record<string, number>; // asset id -> whole percent (0 = not held)

export interface AssetInfo {
  id: string;
  name: string;
  currency: string;
  start: string; // YYYY-MM
  end: string;
  expense_ratio: number;
}

export interface Meta {
  version: string;
  max_assets: number;
  categories: { id: string; name: string; assets: AssetInfo[] }[];
  settings: {
    currency: string;
    inflation_adjusted: boolean;
    rebalance_period_months: number;
    slab_rate: number;
    backtest_corpus: number;
    retirement_years: number;
    retirement_simulations: number;
    retirement_corpus: number;
    baseline_years: number;
    baseline_percentile: number;
    reported_percentile: number;
    box_percentiles: number[];
  };
  crises: Crisis[];
  universe: UniverseInfo | null; // null while the universe isn't available
}

/** Every portfolio of up to `max_assets` of `assets`, in 10% steps (see universeOption). */
export interface UniverseInfo {
  assets: string[];
  max_assets: number;
  portfolios: number;
  period: { start: string; end: string };
}

/** A density map of the universe's portfolios on one risk-vs-return chart. */
export interface Cloud {
  x: "standard_deviation" | "ulcer_index";
  y: "cagr" | "baseline_15y";
  x_range: [number, number];
  y_range: [number, number];
  bins: [number, number];
  cells: number[]; // flat [x cell, y cell, portfolios, ...], non-empty cells only
  frontier: [number, number][]; // by risk
  assets: Record<string, [number, number]>; // each asset on its own
}

export interface Universe {
  version: string;
  inflation_adjusted: boolean;
  portfolios: number;
  period: { start: string; end: string };
  charts: { std_cagr: Cloud; ulcer_baseline15: Cloud };
}

/** A portfolio's measures over the universe's period, computed as for the universe. */
export type UniversePoint = Record<Cloud["x"] | Cloud["y"], number | null>;

export interface Crisis {
  name: string;
  start: string;
  end: string | null; // null: still going on
}

export interface Box {
  count: number;
  min: number;
  p5: number;
  p25: number;
  p50: number;
  p75: number;
  p95: number;
  max: number;
}

export interface Backtest {
  version: string;
  weights: string;
  inflation_adjusted: boolean; // real returns (after inflation), or nominal
  period: { start: string; end: string; months: number };
  headline: {
    cagr: number;
    baseline: number | null; // null if the history is shorter than the baseline period
    max_drawdown: { depth: number; peak: string | null; trough: string | null; recovery: string | null };
    longest_drawdown: { months: number; peak: string | null; recovery: string | null };
    ulcer_index: number;
    standard_deviation: number | null;
    sharpe_ratio: number | null;
    sortino_ratio: number | null;
    risk_period: { start: string; end: string } | null;
  };
  heatmap: {
    start_months: string[];
    holding_period_months: number[]; // from 12, a quarter apart
    values: (number | null)[][]; // [start][holding period]
  };
  drawdowns: { start: string; values: number[] }; // one value per month from `start`
  rolling: { years: number; first_end: string; values: number[]; box: Box }[];
  universe: UniversePoint | null; // null if the portfolio holds assets outside the universe
}

export interface Retirement {
  version: string;
  weights: string;
  history: { start: string; end: string; months: number };
  years: number;
  simulations: number;
  safe: number;
  perpetual: number;
  safe_box: Box;
  perpetual_box: Box;
}

/** `id:percent,...` for the assets held, sorted by id: the API's canonical form. */
export function canonicalWeights(weights: Weights): string {
  return Object.keys(weights)
    .filter((id) => weights[id] > 0)
    .sort()
    .map((id) => `${id}:${weights[id]}`)
    .join(",");
}

function query(weights: string, period: Period): string {
  return `w=${weights}` + (period.from ? `&from=${period.from}` : "") + (period.to ? `&to=${period.to}` : "");
}

export function parseWeights(text: string): Weights {
  const weights: Weights = {};
  for (const part of text.split(",")) {
    const [id, percent] = part.split(":");
    const value = Number(percent);
    if (id && Number.isInteger(value) && value > 0 && value <= 100) weights[id] = value;
  }
  return weights;
}

/** Months to measure a portfolio over, within its history (YYYY-MM, either optional): to
 * compare portfolios over the months they share. The API ignores months outside the history. */
export interface Period {
  from?: string;
  to?: string;
}

export class ApiError extends Error {}

export class Api {
  private metaPromise: Promise<Meta> | null = null;
  private results = new Map<string, Promise<unknown>>();

  constructor(private base: string) {}

  meta(): Promise<Meta> {
    this.metaPromise ??= this.fetchJson<Meta>("/v1/meta").catch((error) => {
      this.metaPromise = null;
      throw error;
    });
    return this.metaPromise;
  }

  /** Real returns (after inflation) by default; nominal if `real` is false. */
  backtest(weights: string, real = true, period: Period = {}): Promise<Backtest> {
    return this.result<Backtest>(real ? "backtest" : "backtest-nominal", query(weights, period));
  }

  retirement(weights: string, period: Period = {}): Promise<Retirement> {
    return this.result<Retirement>("retirement", query(weights, period));
  }

  /** The universe's clouds, real or nominal (only when `meta().universe` isn't null). */
  universe(real = true): Promise<Universe> {
    return this.result<Universe>(real ? "universe" : "universe-nominal", null);
  }

  private async result<T>(kind: string, search: string | null, retried = false): Promise<T> {
    const { version } = await this.meta();
    const key = search === null ? `${version}/${kind}` : `${version}/${kind}?${search}`;
    let promise = this.results.get(key) as Promise<T> | undefined;
    if (!promise) {
      promise = this.fetchJson<T>(`/v1/${key}`);
      this.results.set(key, promise);
      promise.catch(() => this.results.delete(key));
    }
    try {
      return await promise;
    } catch (error) {
      // the data was updated since the page loaded: get the new version and retry once
      if (!retried && error instanceof ApiError && error.message === "stale") {
        this.metaPromise = null;
        return this.result<T>(kind, search, true);
      }
      throw error;
    }
  }

  private async fetchJson<T>(path: string): Promise<T> {
    let response: Response;
    try {
      response = await fetch(this.base + path);
    } catch {
      throw new ApiError("The analysis server can't be reached. Please try again in a moment.");
    }
    if (response.status === 404 && path !== "/v1/meta") throw new ApiError("stale");
    if (!response.ok) {
      const body = await response.json().catch(() => null);
      throw new ApiError(body?.error ?? `The analysis server answered ${response.status}.`);
    }
    return response.json() as Promise<T>;
  }
}
