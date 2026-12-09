/**
 * Core domain types for the Daily Stock Digest CLI.
 */

/** A single line in the user's portfolio / watchlist. */
export interface Holding {
  /** Normalized (uppercase) ticker symbol. */
  symbol: string;
  /** Human-readable company name. */
  name: string;
  /** Optional number of shares held (enables P/L mode). */
  shares?: number;
  /** Optional cost basis per share (enables P/L mode). */
  costBasis?: number;
  /** ISO timestamp of when the holding was added. */
  addedAt: string;
}

/** The persisted portfolio document (portfolio.json). */
export interface Portfolio {
  holdings: Holding[];
}

/** A normalized, market-ready quote for one symbol. */
export interface Quote {
  symbol: string;
  name: string;
  price: number;
  /** Absolute change vs. previous close. */
  change: number;
  /** Percentage change vs. previous close. */
  changePercent: number;
  currency: string;
  previousClose: number;
  dayHigh: number;
  dayLow: number;
  fiftyTwoWeekHigh: number;
  fiftyTwoWeekLow: number;
  volume: number;
  /** Unix seconds of the last trade. */
  marketTime: number;
  /** Daily closes for the last month, oldest to newest (last entry is the current price). */
  closes: number[];
}

/** A single result from the Yahoo Finance search endpoint. */
export interface SearchResult {
  symbol: string;
  name: string;
  quoteType: string;
  exchange: string;
}

/** The result of resolving a user's `add` input to a concrete symbol. */
export interface ResolvedSymbol {
  symbol: string;
  name: string;
  source: 'direct' | 'search';
  /** Present when the input was ambiguous (multiple candidates). */
  candidates?: SearchResult[];
}

/** Profit/loss figures for a holding that has shares + cost basis. */
export interface ProfitLoss {
  marketValue: number;
  costValue: number;
  profitLoss: number;
  profitLossPercent: number;
}

/** A fully computed row for the `status` / `watch` views. */
export interface StatusRow {
  symbol: string;
  name: string;
  price: number;
  change: number;
  changePercent: number;
  currency: string;
  shares?: number;
  costBasis?: number;
  marketValue?: number;
  costValue?: number;
  profitLoss?: number;
  profitLossPercent?: number;
  /** Intraday range (0 when unavailable). */
  dayHigh?: number;
  dayLow?: number;
  fiftyTwoWeekHigh?: number;
  fiftyTwoWeekLow?: number;
  volume?: number;
  /** % change vs. 5 trading days ago (undefined when history is too short). */
  weekChangePercent?: number;
  /** % change over the last month (undefined when history is too short). */
  monthChangePercent?: number;
}

/** Error thrown when a quote cannot be fetched for a symbol. */
export class QuoteError extends Error {
  constructor(
    message: string,
    public readonly symbol?: string,
  ) {
    super(message);
    this.name = 'QuoteError';
  }
}