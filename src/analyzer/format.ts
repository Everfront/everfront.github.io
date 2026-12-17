// Number and date formatting shared by the headline, charts and tables.

const MINUS = "−";

/** A fraction as a percentage: 0.0712 -> "7.1%", -0.4 -> "−40.0%". */
export function pct(value: number | null | undefined, digits = 1): string {
  if (value == null || Number.isNaN(value)) return "–";
  const text = (Math.abs(value) * 100).toFixed(digits);
  const zero = Number(text) === 0;
  return `${value < 0 && !zero ? MINUS : ""}${text}%`;
}

export function ratio(value: number | null | undefined): string {
  if (value == null || Number.isNaN(value)) return "–";
  return (value < 0 ? MINUS : "") + Math.abs(value).toFixed(2);
}

/** Months as "4 years 3 months". */
export function duration(months: number): string {
  const years = Math.floor(months / 12);
  const rest = months % 12;
  const parts = [];
  if (years) parts.push(`${years} year${years === 1 ? "" : "s"}`);
  if (rest || !years) parts.push(`${rest} month${rest === 1 ? "" : "s"}`);
  return parts.join(" ");
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "2008-11" -> "Nov 2008". */
export function monthName(month: string | null | undefined): string {
  if (!month) return "–";
  const [year, m] = month.split("-");
  return `${MONTHS[Number(m) - 1]} ${year}`;
}

export function monthIndex(month: string): number {
  const [year, m] = month.split("-").map(Number);
  return year * 12 + m - 1;
}

export function monthFromIndex(index: number): string {
  const year = Math.floor(index / 12);
  return `${year}-${String((index % 12) + 1).padStart(2, "0")}`;
}

/** `count` consecutive months from `start`. */
export function monthsFrom(start: string, count: number): string[] {
  const first = monthIndex(start);
  return Array.from({ length: count }, (_, i) => monthFromIndex(first + i));
}

/** A whole number with a comma every three digits (1,371,255), whatever the reader's locale. */
export function grouped(n: number): string {
  return String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
}
