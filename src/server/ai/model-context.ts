import type { AiSettings } from './settings.ts';

export type ModelContextSource = 'known' | 'probe' | 'manual';

export interface ModelContextInfo {
  limit: number | null;
  source: ModelContextSource;
  note: string;
}

export interface ModelContextProbeInput {
  baseUrl: string;
  model: string;
  apiKey?: string | null;
}

const MIN_CONTEXT = 2000;
const MAX_CONTEXT = 2_000_000;

const KNOWN_MODEL_CONTEXT: { pattern: RegExp; limit: number }[] = [
  { pattern: /^deepseek-(chat|reasoner|v3(?:\.|$)|r1)/i, limit: 65536 },
  { pattern: /^gpt-4\.1/i, limit: 1_047_576 },
  { pattern: /^gpt-4o/i, limit: 128000 },
  { pattern: /^gpt-4-turbo/i, limit: 128000 },
  { pattern: /^o3|^o4/i, limit: 200000 },
  { pattern: /^qwen-plus/i, limit: 131072 },
  { pattern: /^qwen-max/i, limit: 32768 },
  { pattern: /^qwen-turbo/i, limit: 1_000_000 },
  { pattern: /^moonshot-v1-8k/i, limit: 8192 },
  { pattern: /^moonshot-v1-32k/i, limit: 32768 },
  { pattern: /^moonshot-v1-128k/i, limit: 131072 },
  { pattern: /^kimi-k2/i, limit: 256000 },
  { pattern: /^claude-3/i, limit: 200000 },
  { pattern: /^claude-(sonnet|opus)-4/i, limit: 200000 },
  { pattern: /^gemini-1\.5/i, limit: 1_048_576 },
  { pattern: /^gemini-2/i, limit: 1_048_576 },
];

const probeCache = new Map<string, Promise<ModelContextInfo>>();

function normalizeLimit(value: unknown): number | null {
  const parsed = typeof value === 'string' ? Number(value.replace(/[,_]/g, '')) : Number(value);
  if (!Number.isFinite(parsed)) return null;
  if (parsed < MIN_CONTEXT) return null;
  return Math.min(MAX_CONTEXT, Math.floor(parsed));
}

export function knownModelContextLimit(model: string): number | null {
  const name = String(model ?? '').trim();
  for (const entry of KNOWN_MODEL_CONTEXT) {
    if (entry.pattern.test(name)) return entry.limit;
  }
  return null;
}

function originOf(baseUrl: string): string {
  return String(baseUrl ?? '')
    .replace(/\/+$/, '')
    .replace(/\/v1$/i, '');
}

function isLocalBase(baseUrl: string): boolean {
  return /localhost|127\.0\.0\.1|0\.0\.0\.0/i.test(baseUrl);
}

function flattenNumbers(value: unknown, path = '', out: { path: string; value: number | null }[] = []) {
  if (!value || typeof value !== 'object') return out;
  for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
    const nextPath = path ? `${path}.${key}` : key;
    if (typeof item === 'number' || typeof item === 'string') {
      out.push({ path: nextPath, value: normalizeLimit(item) });
    } else if (typeof item === 'object' && item !== null) {
      flattenNumbers(item, nextPath, out);
    }
  }
  return out;
}

const CONTEXT_KEY_PARTS = [
  'context_length',
  'context_window',
  'max_context',
  'context_size',
  'max_input_tokens',
  'input_token_limit',
  'prompt_token_limit',
  'num_ctx',
];

function findContextNumber(value: unknown): number | null {
  const entries = flattenNumbers(value).filter((entry) => entry.value !== null);
  const lowerPath = (entry: { path: string }) => entry.path.toLowerCase().replace(/[-]/g, '_');

  for (const part of CONTEXT_KEY_PARTS) {
    const hit = entries.find((entry) => lowerPath(entry).includes(part));
    if (hit?.value) return hit.value;
  }

  return null;
}

async function probeOllama(input: ModelContextProbeInput, signal: AbortSignal): Promise<ModelContextInfo | null> {
  const origin = originOf(input.baseUrl);
  const res = await fetch(`${origin}/api/show`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    signal,
    body: JSON.stringify({ name: input.model }),
  });
  if (!res.ok) return null;

  const data = await res.json() as Record<string, unknown>;
  const info = (data.modelinfo ?? data.info ?? {}) as Record<string, unknown>;
  const direct =
    normalizeLimit(info['general.context_length']) ??
    normalizeLimit(info['general.num_ctx']) ??
    normalizeLimit(info['llama.context_length']) ??
    normalizeLimit(info.context_length);

  if (direct) {
    return { limit: direct, source: 'probe', note: '来自 Ollama /api/show。' };
  }

  const modelfile = String(data.modelfile ?? '');
  const match = modelfile.match(/^\s*parameter\s+num_ctx\s+(\d+)/im);
  const fromFile = match ? normalizeLimit(match[1]) : null;
  if (fromFile) {
    return { limit: fromFile, source: 'probe', note: '来自 Ollama Modelfile 的 num_ctx。' };
  }

  return null;
}

async function probeModelsEndpoint(input: ModelContextProbeInput, signal: AbortSignal): Promise<ModelContextInfo | null> {
  const origin = originOf(input.baseUrl);
  const headers: Record<string, string> = { Accept: 'application/json' };
  if (input.apiKey) headers.Authorization = `Bearer ${input.apiKey}`;

  const res = await fetch(`${origin}/v1/models`, { headers, signal });
  if (!res.ok) return null;

  const data = await res.json() as Record<string, unknown>;
  const models = Array.isArray(data.data) ? data.data : Array.isArray(data.models) ? data.models : [];
  const wanted = String(input.model ?? '').trim().toLowerCase();
  const match =
    models.find((item) => {
      const row = item && typeof item === 'object' ? (item as Record<string, unknown>) : {};
      return String(row.id ?? row.name ?? '').toLowerCase() === wanted;
    }) ??
    models.find((item) => {
      const row = item && typeof item === 'object' ? (item as Record<string, unknown>) : {};
      return String(row.id ?? row.name ?? '').toLowerCase().startsWith(wanted);
    }) ??
    models[0];

  const limit = match ? findContextNumber(match) : null;
  if (limit) {
    return { limit, source: 'probe', note: '来自服务商 /v1/models。' };
  }

  return null;
}

export async function probeModelContext(input: ModelContextProbeInput): Promise<ModelContextInfo> {
  const key = `${input.baseUrl}|${input.model}|${input.apiKey ? 'key' : 'no-key'}`;
  const cached = probeCache.get(key);
  if (cached) return cached;

  const task: Promise<ModelContextInfo> = (async () => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 6000);

    try {
      if (isLocalBase(input.baseUrl)) {
        const ollama = await probeOllama(input, controller.signal);
        if (ollama) return ollama;
      }

      const remote = await probeModelsEndpoint(input, controller.signal);
      if (remote) return remote;

      const known = knownModelContextLimit(input.model);
      if (known) {
        return { limit: known, source: 'known', note: '来自内置模型上下文表。' };
      }

      return {
        limit: null,
        source: 'manual',
        note: '服务商没有公开上下文长度，且模型不在已知表中；请手动填写。',
      };
    } catch {
      const known = knownModelContextLimit(input.model);
      if (known) {
        return {
          limit: known,
          source: 'known',
          note: '在线探测失败，使用内置模型上下文表。',
        };
      }
      return {
        limit: null,
        source: 'manual',
        note: '在线探测失败，且模型不在已知表中；请手动填写。',
      };
    } finally {
      clearTimeout(timer);
    }
  })();

  probeCache.set(key, task);
  return task;
}

export interface EffectiveContext {
  budget: number;
  limit: number | null;
  source: ModelContextSource;
  clamped: boolean;
}

export function resolveEffectiveContext(
  settings: Pick<AiSettings, 'baseUrl' | 'model' | 'contextBudget'>,
  saved?: { limit?: number | null; source?: ModelContextSource | null },
): EffectiveContext {
  const requested = Math.min(MAX_CONTEXT, Math.max(MIN_CONTEXT, Math.floor(Number(settings.contextBudget) || 24000)));
  const savedLimit = normalizeLimit(saved?.limit);
  const knownLimit = knownModelContextLimit(settings.model);
  const limit = savedLimit ?? knownLimit;
  const source: ModelContextSource = savedLimit ? (saved?.source ?? 'probe') : knownLimit ? 'known' : 'manual';

  if (!limit) return { budget: requested, limit: null, source, clamped: false };

  const safeLimit = Math.min(MAX_CONTEXT, Math.max(MIN_CONTEXT, limit - 1024));
  const budget = Math.min(requested, safeLimit);

  return { budget, limit, source, clamped: budget < requested };
}
