/**
 * Data provider for market data (Yahoo Finance).
 *
 * This module is the ONLY place that talks to an external market-data source.
 * Swap the implementation here to change providers without touching the rest
 * of the app.
 *
 * Endpoints used (no API key required):
 *   - Search:  GET /v1/finance/search?q={query}
 *   - Quote:   GET /v8/finance/chart/{symbol}
 *
 * A User-Agent header is required by Yahoo or requests are rejected.
 */
import type { Quote, SearchResult } from './types.js';
import { QuoteError } from './types.js';

const BASE = 'https://query1.finance.yahoo.com';
const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36';

async function getJson<T>(url: string): Promise<T> {
  const res = await fetch(url, {
    headers: { 'User-Agent': UA, Accept: 'application/json' },
  });
  if (!res.ok) {
    throw new QuoteError(`HTTP ${res.status} from ${url}`);
  }
  return (await res.json()) as T;
}

interface SearchQuote {
  symbol?: string;
  shortname?: string;
  quoteType?: string;
  exchange?: string;
}

interface SearchResponse {
  quotes?: SearchQuote[];
}

/** Search for symbols by name or ticker. */
export async function searchSymbols(query: string): Promise<SearchResult[]> {
  const url = `${BASE}/v1/finance/search?q=${encodeURIComponent(query)}&quotesCount=8&newsCount=0`;
  const data = await getJson<SearchResponse>(url);
  const quotes = data.quotes ?? [];
  return quotes
    .filter((q) => q.symbol && q.shortname)
    .map((q) => ({
      symbol: q.symbol!,
      name: q.shortname!,
      quoteType: q.quoteType ?? '',
      exchange: q.exchange ?? '',
    }));
}

interface ChartMeta {
  symbol?: string;
  longName?: string;
  regularMarketPrice?: number;
  chartPreviousClose?: number;
  previousClose?: number;
  regularMarketChange?: number;
  regularMarketChangePercent?: number;
  fulldayChange?: number;
  fulldayChangePercent?: number;
  currency?: string;
  regularMarketDayHigh?: number;
  regularMarketDayLow?: number;
  fiftyTwoWeekHigh?: number;
  fiftyTwoWeekLow?: number;
  regularMarketVolume?: number;
  regularMarketTime?: number;
}

interface ChartResult {
  meta?: ChartMeta;
  indicators?: { quote?: { close?: (number | null)[] }[] };
}

interface ChartResponse {
  chart?: {
    result?: ChartResult[];
    error?: { code?: string; description?: string };
  };
}

/** Fetch the current quote for a single symbol (plus a month of daily closes). */
export async function getQuote(symbol: string): Promise<Quote> {
  const url = `${BASE}/v8/finance/chart/${encodeURIComponent(symbol)}?range=1mo&interval=1d`;
  const data = await getJson<ChartResponse>(url);

  const error = data.chart?.error;
  const result = data.chart?.result?.[0];
  const meta = result?.meta;
  if (error || !meta) {
    throw new QuoteError(
      `No quote found for "${symbol}"${error ? ` (${error.description})` : ''}`,
      symbol,
    );
  }

  const price = meta.regularMarketPrice ?? 0;
  const prevClose = meta.chartPreviousClose ?? meta.previousClose ?? 0;
  const change = meta.regularMarketChange ?? meta.fulldayChange ?? price - prevClose;
  const changePercent =
    meta.regularMarketChangePercent ?? meta.fulldayChangePercent ?? (prevClose ? (change / prevClose) * 100 : 0);

  return {
    symbol: meta.symbol ?? symbol,
    name: meta.longName ?? symbol,
    price,
    change,
    changePercent,
    currency: meta.currency ?? 'USD',
    previousClose: prevClose,
    dayHigh: meta.regularMarketDayHigh ?? 0,
    dayLow: meta.regularMarketDayLow ?? 0,
    fiftyTwoWeekHigh: meta.fiftyTwoWeekHigh ?? 0,
    fiftyTwoWeekLow: meta.fiftyTwoWeekLow ?? 0,
    volume: meta.regularMarketVolume ?? 0,
    marketTime: meta.regularMarketTime ?? 0,
    closes: extractCloses(result),
  };
}

/** Daily closes oldest → newest, null gaps dropped (Yahoo leaves nulls on missing days). */
function extractCloses(result: ChartResult | undefined): number[] {
  const close = result?.indicators?.quote?.[0]?.close;
  if (!Array.isArray(close)) return [];
  return close.filter((v): v is number => typeof v === 'number' && Number.isFinite(v));
}

/** Fetch quotes for many symbols concurrently. */
export async function getQuotes(symbols: string[]): Promise<Map<string, Quote>> {
  const results = new Map<string, Quote>();
  await Promise.all(
    symbols.map(async (sym) => {
      try {
        results.set(sym, await getQuote(sym));
      } catch {
        // Individual failures are surfaced by the caller via the map.
      }
    }),
  );
  return results;
}