import { describe, it, expect, vi } from 'vitest';
import { computeProfitLoss, buildStatusRow, normalizeSymbol, looksLikeSymbol, resolveSymbol, sumField } from '../src/service.js';
import type { Holding, Quote, SearchResult } from '../src/types.js';

const quote: Quote = {
  symbol: 'AAPL',
  name: 'Apple Inc.',
  price: 200,
  change: 2,
  changePercent: 1,
  currency: 'USD',
  previousClose: 198,
  dayHigh: 201,
  dayLow: 197,
  fiftyTwoWeekHigh: 210,
  fiftyTwoWeekLow: 150,
  volume: 1_000_000,
  marketTime: 0,
  closes: [190, 192, 194, 196, 198, 200],
};

describe('computeProfitLoss', () => {
  it('returns undefined when shares or cost basis are missing', () => {
    expect(computeProfitLoss({ shares: 10, costBasis: undefined }, quote)).toBeUndefined();
    expect(computeProfitLoss({ shares: undefined, costBasis: 100 }, quote)).toBeUndefined();
  });

  it('computes market value, cost, P/L and P/L%', () => {
    const pl = computeProfitLoss({ shares: 10, costBasis: 150 }, quote)!;
    expect(pl.marketValue).toBe(2000);
    expect(pl.costValue).toBe(1500);
    expect(pl.profitLoss).toBe(500);
    expect(pl.profitLossPercent).toBeCloseTo(33.3333, 3);
  });

  it('handles a loss', () => {
    const pl = computeProfitLoss({ shares: 10, costBasis: 250 }, quote)!;
    expect(pl.profitLoss).toBe(-500);
    expect(pl.profitLossPercent).toBeCloseTo(-20, 5);
  });

  it('guards against zero cost value for percent', () => {
    const pl = computeProfitLoss({ shares: 10, costBasis: 0 }, quote)!;
    expect(pl.profitLossPercent).toBe(0);
  });
});

describe('buildStatusRow', () => {
  it('includes P/L fields when holdings are present', () => {
    const holding: Holding = { symbol: 'AAPL', name: 'Apple', shares: 5, costBasis: 180, addedAt: 'x' };
    const row = buildStatusRow(holding, quote);
    expect(row.symbol).toBe('AAPL');
    expect(row.price).toBe(200);
    expect(row.marketValue).toBe(1000);
    expect(row.profitLoss).toBe(100);
    // (200 - 180) / 180 = 11.1111%
    expect(row.profitLossPercent).toBeCloseTo(11.1111, 3);
    // closes [190,192,194,196,198,200]: 1w vs 190 = +5.26%, 1m vs 190 = +5.26%
    expect(row.weekChangePercent).toBeCloseTo(5.2631, 3);
    expect(row.monthChangePercent).toBeCloseTo(5.2631, 3);
    expect(row.dayHigh).toBe(201);
    expect(row.fiftyTwoWeekHigh).toBe(210);
  });

  it('omits momentum when the close series is too short', () => {
    const holding: Holding = { symbol: 'AAPL', name: 'Apple', shares: 5, costBasis: 180, addedAt: 'x' };
    const shortQuote: Quote = { ...quote, closes: [200] };
    const row = buildStatusRow(holding, shortQuote);
    expect(row.weekChangePercent).toBeUndefined();
    expect(row.monthChangePercent).toBeUndefined();
  });

  it('omits P/L fields for watchlist-only holdings', () => {
    const holding: Holding = { symbol: 'AAPL', name: 'Apple', addedAt: 'x' };
    const row = buildStatusRow(holding, quote);
    expect(row.marketValue).toBeUndefined();
    expect(row.profitLoss).toBeUndefined();
  });
});

describe('normalizeSymbol', () => {
  it('uppercases and trims', () => {
    expect(normalizeSymbol(' aapl ')).toBe('AAPL');
  });
  it('removes internal whitespace', () => {
    expect(normalizeSymbol('brk  b')).toBe('BRKB');
  });
});

describe('looksLikeSymbol', () => {
  it('accepts tickers', () => {
    expect(looksLikeSymbol('AAPL')).toBe(true);
    expect(looksLikeSymbol('BRK.B')).toBe(true);
    expect(looksLikeSymbol('aapl')).toBe(true);
  });
  it('rejects names with spaces', () => {
    expect(looksLikeSymbol('apple inc')).toBe(false);
  });
});

describe('resolveSymbol', () => {
  it('returns a direct symbol for ticker-like input without searching', async () => {
    const search = vi.fn(async () => [] as SearchResult[]);
    const res = await resolveSymbol('aapl', search);
    expect(res.source).toBe('direct');
    expect(res.symbol).toBe('AAPL');
    expect(search).not.toHaveBeenCalled();
  });

  it('uses a single equity search match', async () => {
    const search = async (q: string) => [
      { symbol: 'AAPL', name: 'Apple Inc.', quoteType: 'EQUITY', exchange: 'NMS' },
    ];
    const res = await resolveSymbol('apple stock', search);
    expect(res.source).toBe('search');
    expect(res.symbol).toBe('AAPL');
    expect(res.name).toBe('Apple Inc.');
  });

  it('returns candidates for ambiguous input', async () => {
    const search = async () => [
      { symbol: 'GOOG', name: 'Alphabet A', quoteType: 'EQUITY', exchange: 'NMS' },
      { symbol: 'GOOGL', name: 'Alphabet C', quoteType: 'EQUITY', exchange: 'NMS' },
    ];
    const res = await resolveSymbol('alphabet stock', search);
    expect(res.candidates?.length).toBe(2);
  });

  it('falls back to direct when search returns nothing', async () => {
    const search = async () => [] as SearchResult[];
    const res = await resolveSymbol('some company', search);
    expect(res.source).toBe('direct');
    expect(res.symbol).toBe('SOMECOMPANY');
  });
});

describe('sumField', () => {
  it('sums defined values and skips undefined', () => {
    const rows = [1, 2, 3];
    expect(sumField(rows, (n) => n)).toBe(6);
    const mixed: (number | undefined)[] = [1, undefined, 3];
    expect(sumField(mixed, (n) => n)).toBe(4);
  });
});