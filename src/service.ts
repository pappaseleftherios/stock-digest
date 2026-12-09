/**
 * Business logic: symbol normalization, P/L math, and status-row building.
 * Pure functions only — no I/O — so they are trivially unit-testable.
 */
import type { Holding, ProfitLoss, Quote, ResolvedSymbol, SearchResult, StatusRow } from './types.js';

/** Normalize a user-supplied symbol or name: trim, uppercase, strip whitespace. */
export function normalizeSymbol(input: string): string {
  return input.trim().toUpperCase().replace(/\s+/g, '');
}

/** True when the input already looks like a ticker (letters/digits, no spaces). */
export function looksLikeSymbol(input: string): boolean {
  return /^[A-Z][A-Z0-9.\-]{0,9}$/i.test(input.trim());
}

/**
 * Compute profit/loss for a holding given a quote.
 * Returns undefined when the holding lacks shares or cost basis.
 */
export function computeProfitLoss(
  holding: Pick<Holding, 'shares' | 'costBasis'>,
  quote: Pick<Quote, 'price'>,
): ProfitLoss | undefined {
  if (holding.shares == null || holding.costBasis == null) return undefined;
  const marketValue = holding.shares * quote.price;
  const costValue = holding.shares * holding.costBasis;
  const profitLoss = marketValue - costValue;
  const profitLossPercent = costValue !== 0 ? (profitLoss / costValue) * 100 : 0;
  return { marketValue, costValue, profitLoss, profitLossPercent };
}

/**
 * Percent-change momentum from a series of daily closes (oldest → newest).
 * - weekChangePercent: vs. the close 5 trading days ago (needs >= 6 closes).
 * - monthChangePercent: vs. the oldest close in the series (needs >= 2 closes).
 * Fields are undefined when the history is too short.
 */
export function computeMomentum(closes: number[]): {
  weekChangePercent?: number;
  monthChangePercent?: number;
} {
  const out: { weekChangePercent?: number; monthChangePercent?: number } = {};
  if (!Array.isArray(closes) || closes.length < 2) return out;
  const latest = closes[closes.length - 1]!;
  if (closes.length >= 6) {
    const base = closes[closes.length - 6]!;
    if (base > 0) out.weekChangePercent = ((latest - base) / base) * 100;
  }
  const first = closes[0]!;
  if (first > 0) out.monthChangePercent = ((latest - first) / first) * 100;
  return out;
}

/** Build a status row from a holding + its quote. */
export function buildStatusRow(holding: Holding, quote: Quote): StatusRow {
  const pl = computeProfitLoss(holding, quote);
  const momentum = computeMomentum(quote.closes);
  return {
    symbol: holding.symbol,
    name: quote.name || holding.name,
    price: quote.price,
    change: quote.change,
    changePercent: quote.changePercent,
    currency: quote.currency,
    shares: holding.shares,
    costBasis: holding.costBasis,
    marketValue: pl?.marketValue,
    costValue: pl?.costValue,
    profitLoss: pl?.profitLoss,
    profitLossPercent: pl?.profitLossPercent,
    dayHigh: quote.dayHigh,
    dayLow: quote.dayLow,
    fiftyTwoWeekHigh: quote.fiftyTwoWeekHigh,
    fiftyTwoWeekLow: quote.fiftyTwoWeekLow,
    volume: quote.volume,
    weekChangePercent: momentum.weekChangePercent,
    monthChangePercent: momentum.monthChangePercent,
  };
}

/**
 * Resolve a user's `add` input to a concrete symbol.
 *
 * - If the input looks like a ticker, return it directly (source: 'direct').
 * - Otherwise search; if exactly one equity candidate, use it; if multiple,
 *   return the candidates so the caller can prompt the user.
 */
export async function resolveSymbol(
  input: string,
  search: (q: string) => Promise<SearchResult[]>,
): Promise<ResolvedSymbol> {
  const normalized = normalizeSymbol(input);
  if (looksLikeSymbol(input)) {
    return { symbol: normalized, name: normalized, source: 'direct' };
  }

  const results = await search(input);
  const equities = results.filter((r) => r.quoteType === 'EQUITY' || r.quoteType === '');
  const pool = equities.length > 0 ? equities : results;
  if (pool.length === 0) {
    return { symbol: normalized, name: input, source: 'direct' };
  }
  if (pool.length === 1) {
    return { symbol: pool[0]!.symbol, name: pool[0]!.name, source: 'search' };
  }
  return { symbol: normalized, name: input, source: 'search', candidates: pool };
}

/** Sum of a numeric field over rows, ignoring undefined. */
export function sumField<T>(rows: T[], field: (row: T) => number | undefined): number {
  return rows.reduce((acc, row) => acc + (field(row) ?? 0), 0);
}

/** System + user prompt pair for the AI digest. */
export interface DigestPrompt {
  system: string;
  prompt: string;
}

/**
 * Build the prompts for the AI digest from status rows.
 * Pure function — no I/O — so the prompt shape is unit-testable.
 *
 * Default mode produces the short 3-5 bullet digest. With `{ deep: true }` it
 * produces a richer, sectioned analyst report using the extra context fields
 * (day/52-week ranges, volume, 1w/1m momentum, position weights).
 */
export function buildDigestPrompt(
  rows: StatusRow[],
  date: string,
  opts?: { deep?: boolean },
): DigestPrompt {
  if (opts?.deep) return buildDeepDigestPrompt(rows, date);

  const system = [
    'You are a concise stock market analyst writing a daily digest for a personal portfolio.',
    'Write 3-5 short bullet points (each under 20 words) about the snapshot below.',
    'Highlight the biggest movers, concentration risk, and the overall tone (gains vs losses).',
    'Use plain text with "- " bullets only. No markdown headings, no tables, no financial advice disclaimers.',
  ].join(' ');

  const lines = rows.map((r) => {
    const pl =
      r.profitLoss != null && r.profitLossPercent != null
        ? ` P/L ${r.profitLoss >= 0 ? '+' : '-'}${Math.abs(r.profitLoss).toFixed(2)} (${
            r.profitLossPercent >= 0 ? '+' : ''
          }${r.profitLossPercent.toFixed(1)}%)`
        : '';
    return `- ${r.symbol} ${r.name}: ${r.price.toFixed(2)} ${r.currency}, change ${
      r.change >= 0 ? '+' : ''
    }${r.change.toFixed(2)} (${r.changePercent >= 0 ? '+' : ''}${r.changePercent.toFixed(2)}%)${pl}`;
  });

  const hasPl = rows.some((r) => r.marketValue != null);
  const totals = hasPl
    ? `\nPortfolio total: value ${rows.reduce((a, r) => a + (r.marketValue ?? 0), 0).toFixed(2)}, cost ${rows
        .reduce((a, r) => a + (r.costValue ?? 0), 0)
        .toFixed(2)}`
    : '';

  const prompt = `Date: ${date}\nPortfolio snapshot:\n${lines.join('\n')}${totals}\n\nWrite the digest now.`;
  return { system, prompt };
}

/** Format a signed percent, e.g. +3.2% / -1.1%. */
function pct(value: number): string {
  return `${value >= 0 ? '+' : ''}${value.toFixed(1)}%`;
}

/**
 * Deep digest prompts: a sectioned analyst report with trend, range, and
 * concentration context. Uses the same plain-text constraints as the short
 * digest so the output renders cleanly in the terminal.
 */
function buildDeepDigestPrompt(rows: StatusRow[], date: string): DigestPrompt {
  const system = [
    'You are a detailed stock market analyst writing a deep daily digest for a personal portfolio.',
    'Write a plain-text report with these sections, each as a short line "SECTION:" followed by its content:',
    '1. "OVERVIEW:" overall tone, breadth (how many up vs down), and the biggest story of the day in 2-3 sentences.',
    '2. "MOVERS & TRENDS:" the 2-4 most interesting symbols — biggest daily moves and notable 1-week/1-month momentum, using the context given.',
    '3. "CONCENTRATION & RISK:" position weights, overlap exposure, and anything that looks risky (e.g. a large position far from its 52-week high).',
    '4. "P/L COMMENTARY:" only if the snapshot includes P/L data — where the portfolio is up/down overall and which positions drive it.',
    'Keep each section to at most 4 short sentences. Use plain text only: no markdown, no tables, no bullet lists, no financial advice disclaimers.',
  ].join(' ');

  const totalValue = rows.reduce((a, r) => a + (r.marketValue ?? 0), 0);
  const hasPl = rows.some((r) => r.marketValue != null);

  const lines = rows.map((r) => {
    const parts: string[] = [];
    parts.push(`${r.price.toFixed(2)} ${r.currency}`);
    parts.push(`change ${r.change >= 0 ? '+' : ''}${r.change.toFixed(2)} (${pct(r.changePercent)}) today`);
    if (r.dayHigh && r.dayLow) parts.push(`day range ${r.dayLow.toFixed(2)}-${r.dayHigh.toFixed(2)}`);
    if (r.fiftyTwoWeekHigh && r.fiftyTwoWeekLow) {
      const belowHigh =
        r.fiftyTwoWeekHigh > 0 ? ((r.fiftyTwoWeekHigh - r.price) / r.fiftyTwoWeekHigh) * 100 : undefined;
      parts.push(
        `52w range ${r.fiftyTwoWeekLow.toFixed(2)}-${r.fiftyTwoWeekHigh.toFixed(2)}` +
          (belowHigh != null ? ` (${belowHigh.toFixed(0)}% below high)` : ''),
      );
    }
    if (r.volume) parts.push(`volume ${r.volume}`);
    if (r.weekChangePercent != null) parts.push(`1w ${pct(r.weekChangePercent)}`);
    if (r.monthChangePercent != null) parts.push(`1m ${pct(r.monthChangePercent)}`);
    if (r.marketValue != null && totalValue > 0) {
      parts.push(`weight ${((r.marketValue / totalValue) * 100).toFixed(0)}%`);
    }
    if (r.profitLoss != null && r.profitLossPercent != null) {
      parts.push(`P/L ${pct(r.profitLossPercent)}`);
    }
    return `- ${r.symbol} ${r.name}: ${parts.join(', ')}`;
  });

  const totals = hasPl
    ? `\nPortfolio total: value ${totalValue.toFixed(2)}, cost ${rows
        .reduce((a, r) => a + (r.costValue ?? 0), 0)
        .toFixed(2)}`
    : '';

  const prompt = `Date: ${date}\nPortfolio snapshot:\n${lines.join('\n')}${totals}\n\nWrite the deep digest now.`;
  return { system, prompt };
}