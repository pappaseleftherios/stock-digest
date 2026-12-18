import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { promises as fs } from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { loadConfig, preferredModel, configPath } from '../src/config.js';

describe('config', () => {
  let dir: string;

  beforeEach(async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), 'stockdigest-config-'));
  });

  afterEach(async () => {
    await fs.rm(dir, { recursive: true, force: true });
    delete process.env.OLLAMA_MODEL;
  });

  it('configPath points at <cwd>/stockdigest.json', () => {
    expect(configPath('/tmp/x')).toBe(path.join('/tmp/x', 'stockdigest.json'));
  });

  it('loadConfig returns {} when the file is absent', async () => {
    await expect(loadConfig(dir)).resolves.toEqual({});
  });

  it('loadConfig reads the model field', async () => {
    await fs.writeFile(path.join(dir, 'stockdigest.json'), JSON.stringify({ model: 'qwen3.8-27b-cline' }));
    await expect(loadConfig(dir)).resolves.toEqual({ model: 'qwen3.8-27b-cline' });
  });

  it('loadConfig throws a descriptive error on invalid JSON', async () => {
    await fs.writeFile(path.join(dir, 'stockdigest.json'), '{not json');
    await expect(loadConfig(dir)).rejects.toThrow(/stockdigest\.json/);
  });

  it('preferredModel prefers the CLI flag over env and file', async () => {
    process.env.OLLAMA_MODEL = 'env-model';
    await fs.writeFile(path.join(dir, 'stockdigest.json'), JSON.stringify({ model: 'file-model' }));
    await expect(preferredModel('flag-model', dir)).resolves.toBe('flag-model');
  });

  it('preferredModel prefers the env var over the file', async () => {
    process.env.OLLAMA_MODEL = 'env-model';
    await fs.writeFile(path.join(dir, 'stockdigest.json'), JSON.stringify({ model: 'file-model' }));
    await expect(preferredModel(undefined, dir)).resolves.toBe('env-model');
  });

  it('preferredModel falls back to the file value', async () => {
    await fs.writeFile(path.join(dir, 'stockdigest.json'), JSON.stringify({ model: 'file-model' }));
    await expect(preferredModel(undefined, dir)).resolves.toBe('file-model');
  });

  it('preferredModel returns undefined when nothing is configured', async () => {
    await expect(preferredModel(undefined, dir)).resolves.toBeUndefined();
  });

  it('preferredModel ignores an invalid file and returns undefined', async () => {
    const warn = vi.spyOn(console, 'log').mockImplementation(() => {});
    await fs.writeFile(path.join(dir, 'stockdigest.json'), '{not json');
    await expect(preferredModel(undefined, dir)).resolves.toBeUndefined();
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('stockdigest.json'));
    warn.mockRestore();
  });
});