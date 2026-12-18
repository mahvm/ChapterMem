import type { AiApiMode, AiSettings } from './settings.ts';
import type { ProviderApi } from './types.ts';
import { originOf } from './transport.ts';

let ollamaProbe: { origin: string; ok: boolean } | null = null;

async function isOllamaNative(settings: AiSettings): Promise<boolean> {
  const origin = originOf(settings.baseUrl);
  if (!/localhost|127\.0\.0\.1|0\.0\.0\.0/.test(origin)) return false;
  if (ollamaProbe?.origin === origin) return ollamaProbe.ok;

  try {
    const res = await fetch(`${origin}/api/version`, {
      signal: AbortSignal.timeout(1500),
    });
    const json = res.ok ? await res.json().catch(() => null) : null;
    const ok = Boolean(json?.version);
    ollamaProbe = { origin, ok };
    return ok;
  } catch {
    ollamaProbe = { origin, ok: false };
    return false;
  }
}

/** 把不透明的 baseUrl/model 配置归一化为显式 API 协议。 */
export async function resolveProviderApi(settings: AiSettings): Promise<ProviderApi> {
  const api: AiApiMode = settings.api ?? 'auto';
  if (api !== 'auto') return api;

  if (/\/anthropic\b|anthropic/i.test(settings.baseUrl)) {
    return 'anthropic-messages';
  }
  if (await isOllamaNative(settings)) return 'ollama-native';
  return 'openai-completions';
}
