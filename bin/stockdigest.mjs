#!/usr/bin/env node
/**
 * Bin entry point for `stockdigest`.
 *
 * Plain `node` cannot execute TypeScript, so this wrapper re-launches the
 * current node binary with tsx's ESM loader (`--import tsx`) pointed at the
 * real CLI entry. stdio is inherited so interactive commands (e.g. `watch`)
 * keep their spinner and Ctrl+C handling.
 */
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const entry = fileURLToPath(new URL('../src/main.ts', import.meta.url));
const child = spawn(
  process.execPath,
  ['--import', 'tsx', entry, ...process.argv.slice(2)],
  { stdio: 'inherit' },
);
child.on('exit', (code, signal) => {
  if (signal) process.kill(process.pid, signal);
  else process.exit(code ?? 0);
});