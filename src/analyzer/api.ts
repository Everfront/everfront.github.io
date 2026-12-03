// Client of the PortfolioAnalyzer API (PortfolioAnalyzer/src/portfolio_analyzer/api.py).
// Results depend only on the API's `version`, the endpoint and the weights, so each is fetched once
// per page view and kept in memory.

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
}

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

export function parseWeights(text: string): Weights {
  const weights: Weights = {};
  for (const part of text.split(",")) {
    const [id, percent] = part.split(":");
    const value = Number(percent);
    if (id && Number.isInteger(value) && value > 0 && value <= 100) weights[id] = value;
  }
  return weights;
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
  backtest(weights: string, real = true): Promise<Backtest> {
    return this.result<Backtest>(real ? "backtest" : "backtest-nominal", weights);
  }

  retirement(weights: string): Promise<Retirement> {
    return this.result<Retirement>("retirement", weights);
  }

  private async result<T>(kind: string, weights: string, retried = false): Promise<T> {
    const { version } = await this.meta();
    const key = `${version}/${kind}?w=${weights}`;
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
        return this.result<T>(kind, weights, true);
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
