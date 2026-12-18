# Daily Stock Digest

A terminal CLI for tracking a stock portfolio / watchlist with **live quotes** and **local, private AI insights**. Your holdings live in a small JSON file in your working directory; market data comes from Yahoo Finance; and AI digests are generated entirely on your machine by [Ollama](https://ollama.com) — no API keys, no cloud, no data leaving your computer.

```
$ stockdigest status

Symbol  Name              Price      Change    %Chg
AAPL    Apple Inc.        $198.20    +$2.10    +1.07%
NVDA    NVIDIA Corp.      $132.45    -$3.02    -2.23%
```

## Features

- **Portfolio & watchlist** — add tickers with or without a position (shares + cost basis), remove, and list them.
- **Live status table** — one-shot `status` or auto-refreshing `watch` (price, change, % change, and full P/L columns when you record a position).
- **Local AI digest** — `digest` / `insights` turns your live snapshot into a short bullet summary, or a richer sectioned analyst report with `--deep`. Powered by a local Ollama model.
- **Interactive setup** — `init` writes a `stockdigest.json` with your preferred model, using an in-terminal picker (no extra prompt library).
- **Private by design** — AI runs locally; portfolio and config files stay on disk and are gitignored.

## Requirements

- **Node.js ≥ 18** (uses native `fetch` and `node:readline/promises`).
- **(Optional) [Ollama](https://ollama.com)** — only needed for the AI `digest` / `insights` commands. Everything else works without it.

## Install

```bash
git clone <this-repo>
cd Daily\ Stock\ Digest
npm install
```

The CLI is exposed as a `stockdigest` bin. From the project directory you can also run it directly with `npm start -- <command>` (e.g. `npm start -- status`).

## Quick start

```bash
# 1. Add a few tickers (watchlist entries — no position)
stockdigest add NVDA
stockdigest add AAPL

# 2. Or add a real position: 10 shares @ $190 cost basis
stockdigest add AAPL -s 10 -c 190

# 3. See live status
stockdigest status

# 4. (Optional) Set your preferred local model, then get an AI digest
ollama pull qwen3
stockdigest init
stockdigest digest
```

## Commands

| Command | Description |
| --- | --- |
| `search <query>` | Search for symbols by name or ticker. |
| `add <input>` | Add a symbol to the portfolio. Accepts a ticker or a company name (auto-suggested). Use `-s` / `-c` to record a position. |
| `remove <symbol>` | Remove a symbol from the portfolio. |
| `list` | List the portfolio (no live data). |
| `status` | Show live status of all holdings. |
| `watch` | Live-refreshing status table (Ctrl+C to stop). |
| `digest` / `insights` | Live status plus an AI digest from a local Ollama model. |
| `init` | Create `stockdigest.json` with a preferred Ollama model. |

### `search`

```bash
stockdigest search "nvidia"
```

### `add`

```bash
stockdigest add NVDA                    # watchlist entry (no position)
stockdigest add AAPL -s 10 -c 190       # position: 10 shares @ $190 cost basis
```

- Pass a **ticker** to add directly, or a **company name** to search and resolve it.
- If the name matches multiple symbols, you'll be shown the candidates and asked to re-run with the exact ticker.
- `-s, --shares <n>` — number of shares held.
- `-c, --cost <n>` — cost basis per share.
- P/L columns appear in `status` / `watch` only when a holding has both `shares` and `costBasis`.

### `remove`

```bash
stockdigest remove AAPL
```

### `list`

```bash
stockdigest list
```

### `status`

```bash
stockdigest status
```

One-shot live table. Columns: `Symbol`, `Name`, `Price`, `Change`, `%Chg`, plus `Shares`, `Cost`, `Value`, `P/L`, `P/L %` (and a `TOTAL` row) when any holding has position data.

### `watch`

```bash
stockdigest watch            # refresh every 10s (default)
stockdigest watch -i 5000    # refresh every 5s
```

Clears the screen and re-renders on an interval. Press **Ctrl+C** to stop.
- `-i, --interval <ms>` — refresh interval in milliseconds (default `10000`).

### `digest` / `insights`

```bash
stockdigest digest                     # status table + short AI digest
stockdigest digest --deep              # richer, sectioned digest (slower)
stockdigest insights --no-table        # AI digest only, no status table
stockdigest digest -m qwen3            # use a specific model for this run
```

- `-m, --model <name>` — Ollama model to use (overrides `stockdigest.json` and `OLLAMA_MODEL`).
- `--no-table` — skip the status table and show only the AI digest.
- `--deep` — a richer, sectioned analyst report (Overview, Movers & Trends, Concentration & Risk, P/L Commentary) using trend/range context. Slower than the default.

The default digest is 3–5 short bullets highlighting the biggest movers, concentration risk, and overall tone.

### `init`

```bash
stockdigest init                        # interactive picker (on a TTY)
stockdigest init -m qwen3.8-27b-cline  # save a specific model (skips the picker)
stockdigest init --force                # overwrite an existing stockdigest.json
```

- Queries Ollama for installed **text-capable** models and writes your choice to `stockdigest.json`.
- On an interactive terminal with multiple models, you get a numbered picker (enter a number, an exact name, or `0` to cancel). With a single model it's used automatically.
- Non-interactive (piped) with no `-m` defaults to the first text model.
- The chosen model is validated against the live list, so stale or invalid names fail with the available list.
- Refuses to overwrite an existing file unless `--force` is given.

## Configuration

### `portfolio.json`

Your portfolio lives in `portfolio.json` in the current working directory. It's created automatically on the first `add` and written atomically (temp file + rename) so a crash never corrupts it.

```json
{
  "holdings": [
    {
      "symbol": "AAPL",
      "name": "Apple Inc.",
      "shares": 10,
      "costBasis": 190,
      "addedAt": "2026-01-01T00:00:00.000Z"
    }
  ]
}
```

`shares` and `costBasis` are optional — omit them for a watchlist-only entry.

### `stockdigest.json`

An optional local config holding your preferred Ollama model, created by `stockdigest init`.

```json
{
  "model": "qwen3.8-27b-cline:latest"
}
```

Both `portfolio.json` and `stockdigest.json` are gitignored — they're personal and never committed.

### Environment variables

| Variable | Purpose | Default |
| --- | --- | --- |
| `OLLAMA_HOST` | Ollama server base URL. Accepts `host:port` or a full URL. | `http://localhost:11434` |
| `OLLAMA_MODEL` | Preferred model name (see precedence below). | — |

### Model selection precedence

When `digest` / `insights` needs a model, the first match wins:

1. `-m, --model` flag
2. `OLLAMA_MODEL` environment variable
3. `model` field in `stockdigest.json`
4. The first text-capable model installed in Ollama (auto-pick)

## Development

```bash
npm run typecheck   # tsc --noEmit
npm test            # vitest run
npm run build       # tsc (emits to dist/)
npm start           # run the CLI via tsx
```

### Project structure

```
bin/stockdigest.mjs   # bin wrapper — re-launches src/main.ts through tsx
src/
  main.ts             # CLI entry point (commander) and command handlers
  ai.ts               # Ollama client (list models, generate, model resolution)
  config.ts           # stockdigest.json load/write + preferred-model precedence
  quotes.ts           # Yahoo Finance quote/search fetching
  service.ts          # pure business logic: P/L, momentum, prompts, symbol resolve
  render.ts           # number/price formatting and the status table
  storage.ts          # portfolio.json load/save (atomic writes)
  types.ts            # shared TypeScript types
tests/                # vitest unit tests
```

### Testing

The suite covers the pure logic (P/L math, momentum, prompts, symbol resolution), the Ollama client (with `fetch` stubbed), config load/write, and storage. Run with `npm test`.

## License

MIT
