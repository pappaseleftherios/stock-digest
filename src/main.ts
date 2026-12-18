#!/usr/bin/env node
/**
 * Daily Stock Digest — CLI entry point.
 *
 * Commands:
 *   search <query>            Search for symbols
 *   add <symbol> [name]       Add to portfolio (auto-suggests unknown names)
 *   remove <symbol>           Remove from portfolio
 *   list                      List the portfolio
 *   status                    Show live status of all holdings
 *   watch                     Live-refreshing status (Ctrl+C to stop)
 *   digest                    Live status + AI digest from a local Ollama model
 *   init                      Create stockdigest.json with a preferred model
 */
import { Command } from 'commander';
import chalk from 'chalk';
import ora from 'ora';
import { promises as fs } from 'node:fs';
import { loadPortfolio, savePortfolio } from './storage.js';
import { getQuote, getQuotes, searchSymbols } from './quotes.js';
import { buildDigestPrompt, buildStatusRow, normalizeSymbol, resolveSymbol } from './service.js';
import { renderStatusTable } from './render.js';
import { generate, resolveModel, listModelInfo, isTextModel } from './ai.js';
import type { ModelInfo } from './ai.js';
import { preferredModel, writeConfig, configPath } from './config.js';
import type { Holding, StatusRow } from './types.js';

const program = new Command();
program
  .name('stockdigest')
  .description(
    [
      'Daily Stock Digest — track a stock portfolio/watchlist with live quotes,',
      'and generate AI insights from a local Ollama model.',
    ].join(' '),
  )
  .version('1.0.0');

program.addHelpText(
  'after',
  `
Examples:
  stockdigest search "nvidia"              Find a ticker by name or partial match
  stockdigest add NVDA                     Add a watchlist entry (no position)
  stockdigest add AAPL -s 10 -c 190       Add a position (10 shares @ $190 cost basis)
  stockdigest list                         Show saved holdings (no live data)
  stockdigest status                       One-shot live status table
  stockdigest watch -i 5000                Auto-refresh the table every 5 seconds
  stockdigest digest -m qwen3              AI digest of your portfolio
  stockdigest digest --deep                Richer, sectioned AI digest (slower)
  stockdigest insights --no-table          AI digest only, without the status table
  stockdigest init                         Create stockdigest.json (interactive picker)
  stockdigest init -m qwen3.8-27b-cline    Create stockdigest.json with a specific model
  stockdigest init --force                 Overwrite an existing stockdigest.json

Notes:
  - Your portfolio is stored in portfolio.json in the current directory.
  - Live quotes are fetched from Yahoo Finance.
  - digest/insights requires a local Ollama server (default: http://localhost:11434);
    set OLLAMA_HOST to override.
  - Model selection (highest priority first): -m/--model, OLLAMA_MODEL env var,
    "model" in stockdigest.json, otherwise the first text model in Ollama.
  - Run "stockdigest help <command>" for details on a single command.
`,
);

// ---------------------------------------------------------------------------
// search
// ---------------------------------------------------------------------------
program
  .command('search')
  .description('Search for symbols by name or ticker')
  .argument('<query>', 'text to search for')
  .action(async (query: string) => {
    const spinner = ora(`Searching for "${query}"…`).start();
    try {
      const results = await searchSymbols(query);
      spinner.stop();
      if (results.length === 0) {
        console.log(chalk.yellow(`No results for "${query}".`));
        return;
      }
      console.log(`\n${chalk.bold('Results for "')}${query}${chalk.bold('"')}\n`);
      for (const r of results) {
        console.log(
          `  ${chalk.bold(r.symbol)}  ${chalk.dim(r.exchange)}  ${r.name}  ${chalk.dim(r.quoteType)}`,
        );
      }
    } catch (err) {
      spinner.stop();
      fail(err);
    }
  });

// ---------------------------------------------------------------------------
// add
// ---------------------------------------------------------------------------
program
  .command('add')
  .description('Add a symbol to the portfolio (auto-suggests unknown names). Use -s/-c to record a position.')
  .argument('<input>', 'ticker symbol or company name')
  .option('-s, --shares <n>', 'number of shares held', parseNumber)
  .option('-c, --cost <n>', 'cost basis per share', parseNumber)
  .action(async (input: string, opts: { shares?: number; cost?: number }) => {
    const resolved = await resolveSymbol(input, searchSymbols);

    if (resolved.candidates && resolved.candidates.length > 0) {
      console.log(chalk.yellow(`Multiple matches for "${input}". Pick one:`));
      resolved.candidates.forEach((c, i) => {
        console.log(`  ${i + 1}. ${chalk.bold(c.symbol)}  ${c.name}  ${chalk.dim(c.exchange)}`);
      });
      console.log(chalk.dim(`Then run: stockdigest add ${resolved.candidates[0]!.symbol}`));
      return;
    }

    const symbol = resolved.symbol;
    const spinner = ora(`Fetching quote for ${symbol}…`).start();
    let name = resolved.name;
    try {
      const quote = await getQuote(symbol);
      name = quote.name || resolved.name;
      spinner.succeed(`Resolved ${chalk.bold(symbol)} → ${name}`);
    } catch {
      spinner.stop();
      console.log(chalk.yellow(`Could not verify "${symbol}" against the market. Adding by name only.`));
    }

    const holding: Holding = {
      symbol,
      name,
      shares: opts.shares,
      costBasis: opts.cost,
      addedAt: new Date().toISOString(),
    };

    const portfolio = await loadPortfolio();
    if (portfolio.holdings.some((h) => h.symbol === symbol)) {
      console.log(chalk.yellow(`${symbol} is already in your portfolio.`));
      return;
    }
    portfolio.holdings.push(holding);
    await savePortfolio(portfolio);
    console.log(chalk.green(`Added ${chalk.bold(symbol)} to your portfolio.`));
  });

// ---------------------------------------------------------------------------
// remove
// ---------------------------------------------------------------------------
program
  .command('remove')
  .description('Remove a symbol from the portfolio')
  .argument('<symbol>', 'ticker symbol to remove')
  .action(async (symbol: string) => {
    const sym = normalizeSymbol(symbol);
    const portfolio = await loadPortfolio();
    const idx = portfolio.holdings.findIndex((h) => h.symbol === sym);
    if (idx === -1) {
      console.log(chalk.red(`${sym} is not in your portfolio.`));
      return;
    }
    portfolio.holdings.splice(idx, 1);
    await savePortfolio(portfolio);
    console.log(chalk.green(`Removed ${chalk.bold(sym)} from your portfolio.`));
  });

// ---------------------------------------------------------------------------
// list
// ---------------------------------------------------------------------------
program
  .command('list')
  .description('List the portfolio (no live data)')
  .action(async () => {
    const portfolio = await loadPortfolio();
    if (portfolio.holdings.length === 0) {
      console.log(chalk.yellow('Your portfolio is empty. Use "stockdigest add <symbol>" to add one.'));
      return;
    }
    console.log(`\n${chalk.bold(`Portfolio (${portfolio.holdings.length})`)}\n`);
    for (const h of portfolio.holdings) {
      const pl = h.shares != null && h.costBasis != null ? `  ${chalk.dim(`${h.shares} @ ${h.costBasis}`)}` : '';
      console.log(`  ${chalk.bold(h.symbol)}  ${h.name}${pl}`);
    }
    console.log('');
  });

// ---------------------------------------------------------------------------
// status
// ---------------------------------------------------------------------------
program
  .command('status')
  .description('Show live status of all holdings')
  .action(async () => {
    const portfolio = await loadPortfolio();
    if (portfolio.holdings.length === 0) {
      console.log(chalk.yellow('Your portfolio is empty. Use "stockdigest add <symbol>" to add one.'));
      return;
    }
    const rows = await fetchStatusRows(portfolio.holdings);
    printStatus(rows);
  });

// ---------------------------------------------------------------------------
// watch
// ---------------------------------------------------------------------------
program
  .command('watch')
  .description('Live-refreshing status table (default: every 10s, Ctrl+C to stop)')
  .option('-i, --interval <ms>', 'refresh interval in milliseconds', parseNumber, 10000)
  .action(async (opts: { interval: number }) => {
    const portfolio = await loadPortfolio();
    if (portfolio.holdings.length === 0) {
      console.log(chalk.yellow('Your portfolio is empty. Use "stockdigest add <symbol>" to add one.'));
      return;
    }
    const showPl = portfolio.holdings.some((h) => h.shares != null && h.costBasis != null);
    console.log(chalk.dim(`Watching ${portfolio.holdings.length} symbol(s) — refreshing every ${opts.interval / 1000}s. Ctrl+C to stop.\n`));

    let running = true;
    process.on('SIGINT', () => {
      running = false;
      console.log(chalk.dim('\nStopped.'));
      process.exit(0);
    });

    while (running) {
      const rows = await fetchStatusRows(portfolio.holdings);
      const stamp = new Date().toLocaleTimeString();
      console.clear();
      console.log(`${chalk.bold('Daily Stock Digest')}  ${chalk.dim(`updated ${stamp}`)}\n`);
      printStatus(rows, showPl);
      await sleep(opts.interval);
    }
  });

// ---------------------------------------------------------------------------
// digest
// ---------------------------------------------------------------------------
program
  .command('digest')
  .alias('insights')
  .description('Show live status plus an AI digest of your portfolio (requires a local Ollama model)')
  .option('-m, --model <name>', 'Ollama model to use (overrides stockdigest.json and OLLAMA_MODEL; default: first text model)')
  .option('--no-table', 'skip the status table and only show the AI digest')
  .option('--deep', 'richer, sectioned AI digest using trend/range context (slower)')
  .action(async (opts: { model?: string; table: boolean; deep?: boolean }) => {
    const portfolio = await loadPortfolio();
    if (portfolio.holdings.length === 0) {
      console.log(chalk.yellow('Your portfolio is empty. Use "stockdigest add <symbol>" to add one.'));
      return;
    }
    const rows = await fetchStatusRows(portfolio.holdings);
    if (rows.length === 0) {
      console.log(chalk.yellow('No quotes available.'));
      return;
    }
    if (opts.table) {
      printStatus(rows);
    }
    const { system, prompt } = buildDigestPrompt(rows, new Date().toLocaleDateString(), { deep: opts.deep });
    const spinner = ora(opts.deep ? 'Generating deep AI digest…' : 'Generating AI digest…').start();
    try {
      const model = await resolveModel(await preferredModel(opts.model));
      const text = await generate(prompt, { model, system });
      spinner.stop();
      console.log(chalk.bold.cyan('\nAI Digest'), chalk.dim(`(model: ${model})`));
      console.log(text);
      console.log('');
    } catch (err) {
      spinner.stop();
      console.log(chalk.yellow(`AI insights unavailable: ${err instanceof Error ? err.message : String(err)}`));
    }
  });

// ---------------------------------------------------------------------------
// init
// ---------------------------------------------------------------------------
program
  .command('init')
  .description('Create stockdigest.json with a preferred Ollama model')
  .option('-m, --model <name>', 'model to save (skips the interactive picker)')
  .option('--force', 'overwrite an existing stockdigest.json')
  .action(async (opts: { model?: string; force?: boolean }) => {
    const file = configPath();
    const exists = await fileExists(file);

    if (exists && !opts.force) {
      console.log(chalk.yellow(`${file} already exists.`));
      console.log(chalk.dim(`Run "stockdigest init --force" to overwrite it.`));
      return;
    }

    // Fetch the installed models (also validates the Ollama connection).
    const spinner = ora('Querying Ollama for available models…').start();
    let textModels: ModelInfo[];
    try {
      const all = await listModelInfo();
      textModels = all.filter(isTextModel);
      spinner.succeed(`Found ${textModels.length} text model(s) on Ollama.`);
    } catch (err) {
      spinner.stop();
      fail(err);
      return;
    }

    if (textModels.length === 0) {
      console.log(chalk.yellow('No text-generation models found in Ollama.'));
      console.log(chalk.dim('Pull one first (e.g. "ollama pull qwen3") and re-run init.'));
      return;
    }

    // Decide which model to save: explicit flag, or interactive pick.
    let chosen: string | undefined;
    if (opts.model) {
      chosen = opts.model;
    } else if (textModels.length === 1) {
      chosen = textModels[0]!.name;
      console.log(chalk.dim(`Only one text model available — using ${chalk.bold(chosen)}.`));
    } else if (process.stdin.isTTY) {
      chosen = await pickModel(textModels);
      if (!chosen) {
        console.log(chalk.yellow('Aborted — no model selected.'));
        return;
      }
    } else {
      // Non-interactive with no -m: default to the first text model.
      chosen = textModels[0]!.name;
      console.log(chalk.dim(`Non-interactive — defaulting to ${chalk.bold(chosen)}.`));
    }

    // Validate the chosen model against the live list (exact or name-without-tag).
    const match = textModels.find(
      (m) => m.name === chosen || m.name.split(':')[0] === chosen,
    );
    if (!match) {
      const available = textModels.map((m) => m.name).join(', ');
      console.log(chalk.red(`Model "${chosen}" is not an available text model.`));
      console.log(chalk.dim(`Available: ${available}`));
      return;
    }

    const model = match.name;
    try {
      await writeConfig({ model }, process.cwd(), { force: opts.force });
    } catch (err) {
      fail(err);
      return;
    }

    console.log(chalk.green(`Wrote ${chalk.bold(file)}`));
    console.log(chalk.dim(`Preferred model: ${chalk.bold(model)}`));
    console.log('');
    console.log(chalk.dim('Model precedence (highest first):'));
    console.log(chalk.dim('  1. -m/--model flag'));
    console.log(chalk.dim('  2. OLLAMA_MODEL env var'));
    console.log(chalk.dim(`  3. ${file} (this file)`));
    console.log(chalk.dim('  4. first text model in Ollama'));
  });

program.parse(process.argv);

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------
/** True when the file exists. */
async function fileExists(file: string): Promise<boolean> {
  try {
    await fs.access(file);
    return true;
  } catch {
    return false;
  }
}

/**
 * Interactive model picker. Prompts for a number (or exact name) from the
 * text-capable models. Returns the chosen full model name, or undefined if
 * the user cancels / picks nothing.
 */
async function pickModel(models: ModelInfo[]): Promise<string | undefined> {
  const readline = await import('node:readline/promises');
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  try {
    console.log(`\n${chalk.bold('Choose a preferred model:')} (number or exact name)`);
    models.forEach((m, i) => {
      console.log(`  ${i + 1}. ${chalk.bold(m.name)}`);
    });
    console.log(chalk.dim(`  0. cancel`));
    const answer = (await rl.question(`Selection: `)).trim();
    if (!answer || answer === '0') return undefined;
    if (/^\d+$/.test(answer)) {
      const idx = Number(answer) - 1;
      return models[idx]?.name;
    }
    return answer;
  } finally {
    rl.close();
  }
}
async function fetchStatusRows(holdings: Holding[]): Promise<StatusRow[]> {
  const symbols = holdings.map((h) => h.symbol);
  const spinner = ora(`Fetching quotes for ${symbols.length} symbol(s)…`).start();
  const quotes = await getQuotes(symbols);
  spinner.stop();

  const rows: StatusRow[] = [];
  for (const h of holdings) {
    const q = quotes.get(h.symbol);
    if (q) rows.push(buildStatusRow(h, q));
  }
  const missing = holdings.filter((h) => !quotes.has(h.symbol)).map((h) => h.symbol);
  if (missing.length > 0) {
    console.log(chalk.yellow(`Could not fetch: ${missing.join(', ')}`));
  }
  return rows;
}

function printStatus(rows: StatusRow[], showPl?: boolean): void {
  if (rows.length === 0) {
    console.log(chalk.yellow('No quotes available.'));
    return;
  }
  const anyPl = showPl ?? rows.some((r) => r.shares != null && r.costBasis != null);
  console.log(renderStatusTable(rows, { showPl: anyPl }));
  console.log('');
}

function parseNumber(value: string): number {
  const n = Number(value);
  if (Number.isNaN(n)) throw new Error(`Invalid number: ${value}`);
  return n;
}

function fail(err: unknown): void {
  const message = err instanceof Error ? err.message : String(err);
  console.error(chalk.red(`Error: ${message}`));
  process.exitCode = 1;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}