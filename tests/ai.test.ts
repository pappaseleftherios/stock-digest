import { describe, it, expect, vi, afterEach } from 'vitest';
import { listModels, generate, stripThinking, resolveModel, AiError, ollamaBaseUrl } from '../src/ai.js';
import { buildDigestPrompt, computeMomentum } from '../src/service.js';
import type { StatusRow } from '../src/types.js';

const baseRow: StatusRow = {
  symbol: 'AAPL',
  name: 'Apple Inc.',
  price: 200,
  change: 2,
  changePercent: 1,
  currency: 'USD',
};

const plRow: StatusRow = {
  ...baseRow,
  shares: 10,
  costBasis: 180,
  marketValue: 2000,
  costValue: 1800,
  profitLoss: 200,
  profitLossPercent: 11.11,
};

function jsonResponse(body: unknown, ok = true, status = 200): Response {
  return { ok, status, json: async () => body } as unknown as Response;
}

describe('buildDigestPrompt', () => {
  it('includes the date, symbols, and prices', () => {
    const { system, prompt } = buildDigestPrompt([plRow], '2026-07-09');
    expect(prompt).toContain('2026-07-09');
    expect(prompt).toContain('AAPL');
    expect(prompt).toContain('Apple Inc.');
    expect(prompt).toContain('200.00 USD');
    expect(system).toContain('digest');
  });

  it('includes P/L and totals when the holding has shares and cost basis', () => {
    const { prompt } = buildDigestPrompt([plRow], '2026-07-09');
    expect(prompt).toContain('P/L +200.00');
    expect(prompt).toContain('Portfolio total');
  });

  it('omits P/L and totals for watchlist-only rows', () => {
    const { prompt } = buildDigestPrompt([baseRow], '2026-07-09');
    expect(prompt).not.toContain('P/L');
    expect(prompt).not.toContain('Portfolio total');
  });
});

describe('buildDigestPrompt deep mode', () => {
  const deepRow: StatusRow = {
    ...plRow,
    dayHigh: 205,
    dayLow: 198,
    fiftyTwoWeekHigh: 240,
    fiftyTwoWeekLow: 150,
    volume: 50_000_000,
    weekChangePercent: 3.2,
    monthChangePercent: 8.4,
  };

  it('produces a sectioned report with all deep sections and context', () => {
    const { system, prompt } = buildDigestPrompt([deepRow], '2026-07-09', { deep: true });
    expect(system).toContain('OVERVIEW:');
    expect(system).toContain('MOVERS & TRENDS:');
    expect(system).toContain('CONCENTRATION & RISK:');
    expect(system).toContain('P/L COMMENTARY:');
    expect(prompt).toContain('day range 198.00-205.00');
    expect(prompt).toContain('52w range 150.00-240.00');
    expect(prompt).toContain('1w +3.2%');
    expect(prompt).toContain('1m +8.4%');
    expect(prompt).toContain('volume 50000000');
    expect(prompt).toContain('weight 100%');
    expect(prompt).toContain('P/L +11.1%');
  });

  it('keeps the short digest when deep is not requested', () => {
    const { prompt } = buildDigestPrompt([deepRow], '2026-07-09');
    expect(prompt).not.toContain('day range');
    expect(prompt).not.toContain('52w range');
    expect(prompt).not.toContain('1w ');
  });

  it('omits momentum, volume, and ranges when the fields are absent', () => {
    const { prompt } = buildDigestPrompt([plRow], '2026-07-09', { deep: true });
    expect(prompt).not.toContain('1w ');
    expect(prompt).not.toContain('1m ');
    expect(prompt).not.toContain('volume');
    expect(prompt).not.toContain('day range');
  });
});

describe('computeMomentum', () => {
  it('computes week and month change from a close series', () => {
    const out = computeMomentum([100, 102, 104, 106, 108, 110]);
    expect(out.weekChangePercent).toBeCloseTo(10, 5);
    expect(out.monthChangePercent).toBeCloseTo(10, 5);
  });

  it('computes week change from the close 5 trading days ago', () => {
    const closes = [100, 101, 102, 103, 104, 105, 106, 107, 108, 110];
    const out = computeMomentum(closes);
    expect(out.weekChangePercent).toBeCloseTo((6 / 104) * 100, 5);
    expect(out.monthChangePercent).toBeCloseTo(10, 5);
  });

  it('returns an empty object for too-short series', () => {
    expect(computeMomentum([100])).toEqual({});
    expect(computeMomentum([])).toEqual({});
  });

  it('omits week change when fewer than 6 closes but keeps month change', () => {
    const out = computeMomentum([100, 105, 110]);
    expect(out.weekChangePercent).toBeUndefined();
    expect(out.monthChangePercent).toBeCloseTo(10, 5);
  });
});

describe('stripThinking', () => {
  const endTag = '<' + '/think' + '>';
  const startTag = '<' + 'think' + '>';

  it('removes the thought block and keeps the final answer', () => {
    const input = `${startTag}Let me analyze the portfolio...${endTag}\n\n- Bullet one\n- Bullet two`;
    expect(stripThinking(input)).toBe('- Bullet one\n- Bullet two');
  });

  it('keeps text unchanged when no thought tag is present', () => {
    expect(stripThinking('just an answer')).toBe('just an answer');
  });

  it('trims surrounding whitespace', () => {
    expect(stripThinking('   padded   ')).toBe('padded');
  });
});

describe('ollama client', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('ollamaBaseUrl defaults to localhost:11434', () => {
    delete process.env.OLLAMA_HOST;
    expect(ollamaBaseUrl()).toBe('http://localhost:11434');
  });

  it('ollamaBaseUrl honors OLLAMA_HOST and strips trailing slashes', () => {
    process.env.OLLAMA_HOST = 'http://127.0.0.1:11434///';
    expect(ollamaBaseUrl()).toBe('http://127.0.0.1:11434');
  });

  it('ollamaBaseUrl assumes http for Ollama-native host:port values', () => {
    process.env.OLLAMA_HOST = '0.0.0.0:11434';
    expect(ollamaBaseUrl()).toBe('http://0.0.0.0:11434');
  });

  it('ollamaBaseUrl trims surrounding whitespace', () => {
    process.env.OLLAMA_HOST = '  http://localhost:11434  ';
    expect(ollamaBaseUrl()).toBe('http://localhost:11434');
  });

  it('listModels returns the available model names', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse({ models: [{ name: 'qwen3:latest' }] })));
    const models = await listModels('http://localhost:11434');
    expect(models).toEqual(['qwen3:latest']);
  });

  it('listModels throws AiError when the server is unreachable', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new Error('ECONNREFUSED');
      }),
    );
    await expect(listModels('http://localhost:11434')).rejects.toThrow(AiError);
  });

  it('listModels throws AiError on an HTTP error', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse({}, false, 500)));
    await expect(listModels('http://localhost:11434')).rejects.toThrow(/HTTP 500/);
  });

  it('generate auto-picks the first available model', async () => {
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (String(url).includes('/api/tags')) {
        return jsonResponse({ models: [{ name: 'qwen3:latest' }] });
      }
      return jsonResponse({ response: ' - AAPL up 1%\n' });
    });
    vi.stubGlobal('fetch', fetchMock);
    const text = await generate('prompt text', { baseUrl: 'http://localhost:11434' });
    expect(text).toBe('- AAPL up 1%');
    expect(fetchMock).toHaveBeenCalledTimes(2);
    const body = JSON.parse(fetchMock.mock.calls[1]![1]!.body as string);
    expect(body.model).toBe('qwen3:latest');
    expect(body.stream).toBe(false);
    expect(body.prompt).toBe('prompt text');
  });

  it('generate uses an explicit model without listing models', async () => {
    const fetchMock = vi.fn(async () => jsonResponse({ response: 'ok' }));
    vi.stubGlobal('fetch', fetchMock);
    const text = await generate('p', { baseUrl: 'http://localhost:11434', model: 'llama3' });
    expect(text).toBe('ok');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('generate auto-picks a text model, skipping image models', async () => {
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (String(url).includes('/api/tags')) {
        return jsonResponse({
          models: [
            {
              name: 'qwen-image-2.1-turbo-F16:latest',
              details: { family: 'qwen_image', capabilities: ['completion'] },
            },
            {
              name: 'qwen3.8-27b-cline:latest',
              details: { family: 'qwen35', capabilities: ['tools', 'thinking', 'completion'] },
            },
          ],
        });
      }
      return jsonResponse({ response: 'ok' });
    });
    vi.stubGlobal('fetch', fetchMock);
    const text = await generate('p', { baseUrl: 'http://localhost:11434' });
    expect(text).toBe('ok');
    const body = JSON.parse(fetchMock.mock.calls[1]![1]!.body as string);
    expect(body.model).toBe('qwen3.8-27b-cline:latest');
  });

  it('generate throws a helpful error when only image models are available', async () => {
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (String(url).includes('/api/tags')) {
        return jsonResponse({
          models: [
            {
              name: 'qwen-image-2.1-turbo-F16:latest',
              details: { family: 'qwen_image', capabilities: ['completion'] },
            },
          ],
        });
      }
      return jsonResponse({ response: 'ok' });
    });
    vi.stubGlobal('fetch', fetchMock);
    await expect(generate('p', { baseUrl: 'http://localhost:11434' })).rejects.toThrow(
      /No text-generation models available/,
    );
  });

  it('generate throws AiError when the server is unreachable', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new Error('ECONNREFUSED');
      }),
    );
    await expect(generate('p', { baseUrl: 'http://localhost:11434', model: 'llama3' })).rejects.toThrow(AiError);
  });

  it('generate throws AiError when the model reports an error', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse({ error: 'model not found' })));
    await expect(generate('p', { baseUrl: 'http://localhost:11434', model: 'llama3' })).rejects.toThrow(
      /model not found/,
    );
  });

  it('generate throws AiError on an empty completion', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse({ response: '   ' })));
    await expect(generate('p', { baseUrl: 'http://localhost:11434', model: 'llama3' })).rejects.toThrow(/empty/);
  });

  it('generate times out and throws AiError when the server hangs', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(
        (_url: string, init?: RequestInit) =>
          new Promise((_resolve, reject) => {
            init?.signal?.addEventListener('abort', () => reject(new Error('aborted')));
          }),
      ),
    );
    await expect(
      generate('p', { baseUrl: 'http://localhost:11434', model: 'llama3', timeoutMs: 50 }),
    ).rejects.toThrow(AiError);
  });
});

describe('resolveModel', () => {
  const tags = {
    models: [
      { name: 'qwen-image-2.1-turbo-F16:latest', details: { family: 'qwen_image', capabilities: ['completion'] } },
      { name: 'qwen3.8-27b-cline:latest', details: { family: 'qwen35', capabilities: ['tools', 'thinking', 'completion'] } },
      { name: 'llama3:8b', details: { family: 'llama', capabilities: ['completion'] } },
    ],
  };

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('accepts a preferred model by exact name', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse(tags)));
    await expect(resolveModel('qwen3.8-27b-cline:latest')).resolves.toBe('qwen3.8-27b-cline:latest');
  });

  it('matches a preferred model without the :tag suffix', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse(tags)));
    await expect(resolveModel('qwen3.8-27b-cline')).resolves.toBe('qwen3.8-27b-cline:latest');
  });

  it('throws with the available list when the preferred model is missing', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse(tags)));
    const err = (await resolveModel('gpt-4').catch((e) => e)) as Error;
    expect(err).toBeInstanceOf(AiError);
    expect(err.message).toContain('gpt-4');
    expect(err.message).toContain('qwen3.8-27b-cline:latest');
  });

  it('falls back to the first text model when no preference is given', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse(tags)));
    await expect(resolveModel(undefined)).resolves.toBe('qwen3.8-27b-cline:latest');
  });

  it('throws a helpful error when only image models are installed', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse({ models: [tags.models[0]!] })));
    await expect(resolveModel(undefined)).rejects.toThrow(/No text-generation models available/);
  });
});