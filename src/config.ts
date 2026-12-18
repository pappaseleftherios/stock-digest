/**
 * Local CLI configuration (stockdigest.json).
 *
 * Optional per-directory settings, stored next to portfolio.json and never
 * committed. Currently supports a single "model" field that names the
 * preferred Ollama model for digest generation.
 */
import { promises as fs } from 'node:fs';
import * as path from 'node:path';
import chalk from 'chalk';

export interface DigestConfig {
  /** Preferred Ollama model name (applies to digest and --deep). */
  model?: string;
}

/** Resolve the config file path. Defaults to <cwd>/stockdigest.json. */
export function configPath(cwd: string = process.cwd()): string {
  return path.join(cwd, 'stockdigest.json');
}

/** Load the local config, returning {} when the file is absent. */
export async function loadConfig(cwd: string = process.cwd()): Promise<DigestConfig> {
  const file = configPath(cwd);
  try {
    const raw = await fs.readFile(file, 'utf8');
    const parsed = JSON.parse(raw) as Partial<DigestConfig>;
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
      return {};
    }
    throw new Error(`Failed to read ${file}: ${(err as Error).message}`);
  }
}

/**
 * Write the config file atomically (tmp file + rename).
 * Refuses to overwrite an existing file unless `force` is set.
 */
export async function writeConfig(
  config: DigestConfig,
  cwd: string = process.cwd(),
  opts: { force?: boolean } = {},
): Promise<void> {
  const file = configPath(cwd);
  let exists = false;
  try {
    await fs.access(file);
    exists = true;
  } catch {
    exists = false;
  }
  if (exists && !opts.force) {
    throw new Error(`${file} already exists. Re-run with --force to overwrite it.`);
  }
  const tmp = `${file}.${process.pid}.tmp`;
  await fs.writeFile(tmp, `${JSON.stringify(config, null, 2)}\n`);
  await fs.rename(tmp, file);
}

/**
 * Resolve the preferred model name, highest priority first:
 *   1. CLI flag value (from -m/--model)
 *   2. OLLAMA_MODEL environment variable
 *   3. "model" field in stockdigest.json
 * Returns undefined when nothing is set (caller falls back to auto-pick).
 * An unreadable/invalid config file is ignored with a warning.
 */
export async function preferredModel(
  flagModel: string | undefined,
  cwd: string = process.cwd(),
): Promise<string | undefined> {
  const fromFlag = flagModel?.trim();
  if (fromFlag) return fromFlag;
  const fromEnv = process.env.OLLAMA_MODEL?.trim();
  if (fromEnv) return fromEnv;
  try {
    const { model } = await loadConfig(cwd);
    return model?.trim() || undefined;
  } catch (err) {
    console.log(chalk.yellow(`Warning: ignoring invalid stockdigest.json — ${(err as Error).message}`));
    return undefined;
  }
}