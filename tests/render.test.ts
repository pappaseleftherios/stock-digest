import { describe, it, expect, beforeAll } from 'vitest';
import chalk from 'chalk';
import { formatCurrency, formatPercent, formatSignedCurrency, truncate, renderStatusTable } from '../src/render.js';
import type { StatusRow } from '../src/types.js';

beforeAll(() => {
  // Ensure deterministic, color-free output in tests.
  chalk.level = 0;
});

const baseRow: StatusRow = {
  symbol: 'AAPL',
  name: 'Apple Inc.',
  price: 200,
  change: 2,
  changePercent: 1,
  currency: 'USD',
};

describe('formatCurrency', () => {
  it('formats USD with two decimals', () => {
    expect(formatCurrency(1234.5)).toBe('$1,234.50');
  });
  it('falls back gracefully for unknown currencies', () => {
    expect(formatCurrency(10, 'XXX')).toContain('10');
  });
});

describe('formatPercent', () => {
  it('adds a leading plus for gains', () => {
    expect(formatPercent(1.5)).toBe('+1.50%');
  });
  it('keeps a minus for losses', () => {
    expect(formatPercent(-1.5)).toBe('-1.50%');
  });
});

describe('formatSignedCurrency', () => {
  it('prefixes gains with +', () => {
    expect(formatSignedCurrency(12.34)).toBe('+$12.34');
  });
});

describe('truncate', () => {
  it('leaves short strings alone', () => {
    expect(truncate('AAPL', 20)).toBe('AAPL');
  });
  it('truncates long strings with an ellipsis', () => {
    const out = truncate('A'.repeat(50), 10);
    expect(out.length).toBe(10);
    expect(out.endsWith('…')).toBe(true);
  });
});

describe('renderStatusTable', () => {
  it('renders watchlist-only rows without P/L columns', () => {
    const out = renderStatusTable([baseRow], { showPl: false });
    expect(out).toContain('AAPL');
    expect(out).toContain('Apple Inc.');
    expect(out).not.toContain('TOTAL');
  });

  it('renders a TOTAL row when P/L is shown', () => {
    const row: StatusRow = {
      ...baseRow,
      shares: 10,
      costBasis: 180,
      marketValue: 2000,
      costValue: 1800,
      profitLoss: 200,
      profitLossPercent: 11.11,
    };
    const out = renderStatusTable([row], { showPl: true });
    expect(out).toContain('TOTAL');
    expect(out).toContain('$2,000.00');
  });
});