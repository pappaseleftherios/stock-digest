import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { promises as fs } from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { loadPortfolio, savePortfolio, portfolioPath } from '../src/storage.js';
import type { Portfolio } from '../src/types.js';

describe('storage', () => {
  let dir: string;

  beforeEach(async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), 'dsd-test-'));
  });

  afterEach(async () => {
    await fs.rm(dir, { recursive: true, force: true });
  });

  it('portfolioPath resolves to <cwd>/portfolio.json', () => {
    expect(portfolioPath('/tmp/x')).toBe(path.join('/tmp/x', 'portfolio.json'));
  });

  it('returns an empty portfolio when the file does not exist', async () => {
    const p = await loadPortfolio(dir);
    expect(p.holdings).toEqual([]);
  });

  it('round-trips a portfolio through save + load', async () => {
    const portfolio: Portfolio = {
      holdings: [
        { symbol: 'AAPL', name: 'Apple Inc.', addedAt: '2026-01-01T00:00:00.000Z' },
        { symbol: 'MSFT', name: 'Microsoft', shares: 10, costBasis: 300, addedAt: '2026-01-01T00:00:00.000Z' },
      ],
    };
    await savePortfolio(portfolio, dir);
    const loaded = await loadPortfolio(dir);
    expect(loaded.holdings).toEqual(portfolio.holdings);
  });

  it('does not leave a temp file behind after a save', async () => {
    await savePortfolio({ holdings: [] }, dir);
    const tmp = path.join(dir, 'portfolio.json.tmp');
    await expect(fs.access(tmp)).rejects.toThrow();
  });

  it('recovers from a malformed (non-array) holdings field', async () => {
    await fs.writeFile(path.join(dir, 'portfolio.json'), JSON.stringify({ holdings: 'oops' }), 'utf8');
    const p = await loadPortfolio(dir);
    expect(p.holdings).toEqual([]);
  });
});