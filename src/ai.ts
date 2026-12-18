/**
 * Local AI provider (Ollama).
 *
 * This module is the ONLY place that talks to the local model server.
 * The rest of the app depends on the small, pure helpers in service.ts.
 *
 * Ollama exposes a plain HTTP API (no API key required):
 *   - List models:  GET  /api/tags
 *   - Generate:     POST /api/generate  (stream: false)
 *
 * Configuration:
 *   - OLLAMA_HOST env var overrides the base URL (default http://localhost:11434).
 *     Accepts either Ollama's native `host:port` form (e.g. `0.0.0.0:11434`) or
 *     a full URL (e.g. `http://127.0.0.1:11434`).
 *   - The model is auto-picked (first text model) unless one is passed in;
 *     see resolveModel() for preferred-model validation.
 */

/** Error thrown when the local model server cannot be used. */
export class AiError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'AiError';
  }
}

/**
 * Base URL of the Ollama server.
 * Honors the OLLAMA_HOST env var (Ollama's native `host:port` form or a full
 * URL); defaults to http://localhost:11434. A missing scheme is assumed to be
 * http, so both `0.0.0.0:11434` and `http://0.0.0.0:11434` work.
 */
export function ollamaBaseUrl(): string {
  const raw = (process.env.OLLAMA_HOST ?? 'http://localhost:11434').trim();
  const withScheme = /^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(raw) ? raw : `http://${raw}`;
  return withScheme.replace(/\/+$/, '');
}

export interface ModelInfo {
  name: string;
  details?: { family?: string; capabilities?: string[] };
}

interface TagsResponse {
  models?: ModelInfo[];
}

/** List the model names available on the Ollama server. */
export async function listModels(baseUrl: string = ollamaBaseUrl(), timeoutMs = 3000): Promise<string[]> {
  return (await listModelInfo(baseUrl, timeoutMs)).map((m) => m.name);
}

/** List full model metadata (name + capabilities) from the Ollama server. */
export async function listModelInfo(baseUrl: string = ollamaBaseUrl(), timeoutMs = 3000): Promise<ModelInfo[]> {
  let res: Response;
  try {
    res = await fetch(`${baseUrl}/api/tags`, { signal: AbortSignal.timeout(timeoutMs) });
  } catch {
    throw new AiError(`Cannot reach Ollama at ${baseUrl} — is it running?`);
  }
  if (!res.ok) {
    throw new AiError(`Ollama responded with HTTP ${res.status}.`);
  }
  const data = (await res.json()) as TagsResponse;
  return data.models ?? [];
}

/**
 * Closing end-of-thought tag used by reasoning models (e.g. Qwen3).
 * Built via concatenation so the literal token never appears in source.
 */
const END_THINK_TAG = '<' + '/think' + '>';

/**
 * Remove a model's internal chain-of-thought. Reasoning models may emit their
 * reasoning inside thought tags before the real answer; we keep only the text
 * after the LAST closing tag. Non-thinking models have no such tag and pass
 * through unchanged.
 */
export function stripThinking(text: string): string {
  const idx = text.lastIndexOf(END_THINK_TAG);
  return (idx === -1 ? text : text.slice(idx + END_THINK_TAG.length)).trim();
}

export interface GenerateOptions {
  /** Model name; auto-picked (first text model) when omitted. */
  model?: string;
  /** Ollama base URL; defaults to OLLAMA_HOST or http://localhost:11434. Accepts
   *  Ollama's native `host:port` form or a full URL. */
  baseUrl?: string;
  /** Request timeout in milliseconds (default 120s — local 27B models are slow). */
  timeoutMs?: number;
  /** System prompt sent alongside the user prompt. */
  system?: string;
}

/** Generate a completion from the local model. */
export async function generate(prompt: string, opts: GenerateOptions = {}): Promise<string> {
  const baseUrl = opts.baseUrl ?? ollamaBaseUrl();
  const timeoutMs = opts.timeoutMs ?? 120_000;
  const model = opts.model ?? (await resolveModel(undefined, baseUrl));

  let res: Response;
  try {
    res = await fetch(
      `${baseUrl}/api/generate`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ model, prompt, system: opts.system, stream: false, think: false }),
        signal: AbortSignal.timeout(timeoutMs),
      },
    );
  } catch {
    throw new AiError(`Cannot reach Ollama at ${baseUrl} — is it running?`);
  }
  if (!res.ok) {
    throw new AiError(`Ollama responded with HTTP ${res.status}.`);
  }
  const data = (await res.json()) as { response?: string; error?: string };
  if (data.error) throw new AiError(data.error);
  const text = stripThinking(data.response ?? '');
  if (!text) throw new AiError('Ollama returned an empty response.');
  return text;
}

/**
 * Whether a model can be used for text generation. Image models (e.g.
 * `qwen-image-*`) are excluded — they cannot answer text prompts and Ollama
 * returns HTTP 500 when they are. Models without capability metadata are
 * assumed to be text models.
 */
export function isTextModel(model: ModelInfo): boolean {
  const family = model.details?.family ?? '';
  if (/image/i.test(model.name) || /image/i.test(family)) return false;
  const caps = model.details?.capabilities ?? [];
  return caps.length === 0 || caps.includes('completion');
}

/**
 * Resolve the model name to use for generation.
 *
 * When `preferred` is provided, it must match an installed model — either by
 * exact name or by name without the `:tag` suffix (e.g. `qwen3.8-27b-cline`
 * matches `qwen3.8-27b-cline:latest`). A stale name fails loudly with the
 * list of available models instead of silently falling back.
 *
 * When omitted, the first text-capable model is used (image models skipped).
 */
export async function resolveModel(preferred?: string, baseUrl: string = ollamaBaseUrl()): Promise<string> {
  const models = await listModelInfo(baseUrl);
  if (preferred) {
    const match = models.find((m) => m.name === preferred || m.name.split(':')[0] === preferred);
    if (!match) {
      const available = models.map((m) => m.name).join(', ') || '(none installed)';
      throw new AiError(`Model "${preferred}" is not available in Ollama. Available: ${available}.`);
    }
    return match.name;
  }
  const first = models.find(isTextModel)?.name;
  if (!first) {
    throw new AiError(
      'No text-generation models available in Ollama (image models are skipped). ' +
        'Run "ollama pull <model>" first.',
    );
  }
  return first;
}