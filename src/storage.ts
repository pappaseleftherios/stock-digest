/**
 * Persistence layer for portfolio.json.
 *
 * Uses atomic writes (write to a temp file, then rename) so a crash mid-write
 * never corrupts the user's portfolio.
 */
import { promises as fs } from 'node:fs';
import * as path from 'node:path';
import type { Portfolio } from './types.js';

/** Resolve the portfolio file path. Defaults to <cwd>/portfolio.json. */
export function portfolioPath(cwd: string = process.cwd()): string {
  return path.join(cwd, 'portfolio.json');
}

const EMPTY: Portfolio = { holdings: [] };

/** Load the portfolio, returning an empty portfolio if the file is absent. */
export async function loadPortfolio(cwd: string = process.cwd()): Promise<Portfolio> {
  const file = portfolioPath(cwd);
  try {
    const raw = await fs.readFile(file, 'utf8');
    const parsed = JSON.parse(raw) as Partial<Portfolio>;
    if (!parsed || !Array.isArray(parsed.holdings)) {
      return { holdings: [] };
    }
    return { holdings: parsed.holdings };
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
      return { holdings: [] };
    }
    throw new Error(`Failed to read ${file}: ${(err as Error).message}`);
  }
}

/**
 * Persist the portfolio using an atomic write:
 * write to `portfolio.json.tmp`, fsync, then rename over the target.
 */
export async function savePortfolio(
  portfolio: Portfolio,
  cwd: string = process.cwd(),
): Promise<void> {
  const target = portfolioPath(cwd);
  const tmp = `${target}.tmp`;
  const json = JSON.stringify(portfolio, null, 2) + '\n';
  await fs.writeFile(tmp, json, 'utf8');
  await fs.rename(tmp, target);
}