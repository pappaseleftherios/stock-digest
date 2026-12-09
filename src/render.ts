/**
 * Presentation layer: number/price formatting and table rendering.
 */
import chalk from 'chalk';
import Table from 'cli-table3';

type TableInstance = InstanceType<typeof Table>;
import type { StatusRow } from './types.js';

/** Format a number as currency, e.g. $1,234.56 */
export function formatCurrency(value: number, currency = 'USD'): string {
  try {
    return new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency,
    }).format(value);
  } catch {
    return `${currency} ${value.toFixed(2)}`;
  }
}

/** Format a signed percent with color, e.g. +1.23% */
export function formatPercent(value: number): string {
  const sign = value > 0 ? '+' : '';
  const text = `${sign}${value.toFixed(2)}%`;
  return colorize(value, text);
}

/** Format a signed currency amount with color, e.g. +$12.34 */
export function formatSignedCurrency(value: number, currency = 'USD'): string {
  const sign = value > 0 ? '+' : '';
  const text = `${sign}${formatCurrency(value, currency)}`;
  return colorize(value, text);
}

/** Color a value green/red/neutral based on sign. */
export function colorize(value: number, text: string): string {
  if (value > 0) return chalk.green(text);
  if (value < 0) return chalk.red(text);
  return chalk.gray(text);
}

/** Format an integer with thousands separators. */
export function formatInt(value: number): string {
  return new Intl.NumberFormat('en-US').format(value);
}

export interface StatusTableOptions {
  /** Include the P/L columns (only when holdings have shares + cost basis). */
  showPl: boolean;
}

/** Render the status/watch table. */
export function renderStatusTable(rows: StatusRow[], opts: StatusTableOptions): string {
  const table = new Table({
    head: buildHead(opts),
    style: { head: ['cyan'], border: [] },
    wordWrap: true,
  });

  for (const row of rows) {
    table.push(buildRow(row, opts));
  }

  if (opts.showPl) {
    pushTotalsRow(table, rows);
  }

  return table.toString();
}

function buildHead(opts: StatusTableOptions): string[] {
  const head = ['Symbol', 'Name', 'Price', 'Change', '%Chg'];
  if (opts.showPl) head.push('Shares', 'Cost', 'Value', 'P/L', 'P/L %');
  return head;
}

function buildRow(row: StatusRow, opts: StatusTableOptions): string[] {
  const cells: string[] = [
    chalk.bold(row.symbol),
    truncate(row.name, 28),
    formatCurrency(row.price, row.currency),
    formatSignedCurrency(row.change, row.currency),
    formatPercent(row.changePercent),
  ];
  if (opts.showPl) {
    cells.push(
      row.shares != null ? formatInt(row.shares) : '—',
      row.costBasis != null ? formatCurrency(row.costBasis, row.currency) : '—',
      row.marketValue != null ? formatCurrency(row.marketValue, row.currency) : '—',
      row.profitLoss != null ? formatSignedCurrency(row.profitLoss, row.currency) : '—',
      row.profitLossPercent != null ? formatPercent(row.profitLossPercent) : '—',
    );
  }
  return cells;
}

function pushTotalsRow(table: TableInstance, rows: StatusRow[]): void {
  const totalValue = rows.reduce((a, r) => a + (r.marketValue ?? 0), 0);
  const totalCost = rows.reduce((a, r) => a + (r.costValue ?? 0), 0);
  const totalPl = totalValue - totalCost;
  const plPercent = totalCost !== 0 ? (totalPl / totalCost) * 100 : 0;
  const currency = rows[0]?.currency ?? 'USD';

  table.push([
    chalk.bold('TOTAL'),
    '',
    '',
    '',
    '',
    '',
    '',
    chalk.bold(formatCurrency(totalValue, currency)),
    chalk.bold(formatSignedCurrency(totalPl, currency)),
    chalk.bold(formatPercent(plPercent)),
  ]);
}

/** Truncate a string to a max length with an ellipsis. */
export function truncate(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}