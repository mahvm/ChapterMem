import type { AiApiMode } from './settings.ts';

export interface ModelChoice {
  id: string;
  provider: string;
  label: string;
  api: AiApiMode;
  baseUrl: string;
  model: string;
  needsKey: boolean;
  discovered?: boolean;
}

type BuiltInProvider = {
  id: string;
  label: string;
  api: AiApiMode;
  baseUrl: string;
  needsKey: boolean;
  models: string[];
};

const BUILT_IN_PROVIDERS: BuiltInProvider[] = [
  {
    id: 'ollama',
    label: 'Ollama（本地）',
    api: 'auto',
    baseUrl: 'http://127.0.0.1:11434/v1',
    needsKey: false,
    models: ['qwen2.5:7b'],
  },
  {
    id: 'deepseek',
    label: 'DeepSeek',
    api: 'openai-completions',
    baseUrl: 'https://api.deepseek.com/v1',
    needsKey: true,
    models: ['deepseek-chat', 'deepseek-reasoner'],
  },
  {
    id: 'openai',
    label: 'OpenAI',
    api: 'openai-completions',
    baseUrl: 'https://api.openai.com/v1',
    needsKey: true,
    models: ['gpt-4o-mini', 'gpt-4o', 'gpt-4.1-mini', 'gpt-4.1'],
  },
  {
    id: 'dashscope',
    label: '阿里通义（DashScope）',
    api: 'openai-completions',
    baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
    needsKey: true,
    models: ['qwen-plus', 'qwen-max', 'qwen-turbo', 'qwen3-235b-a22b'],
  },
  {
    id: 'moonshot',
    label: 'Kimi（Moonshot）',
    api: 'openai-completions',
    baseUrl: 'https://api.moonshot.cn/v1',
    needsKey: true,
    models: ['moonshot-v1-8k', 'moonshot-v1-32k', 'moonshot-v1-128k'],
  },
  {
    id: 'anthropic',
    label: 'Anthropic 兼容',
    api: 'anthropic-messages',
    baseUrl: 'https://api.anthropic.com',
    needsKey: true,
    models: ['claude-sonnet-4-5', 'claude-3-7-sonnet-latest'],
  },
];

function localOrigin(baseUrl: string): boolean {
  return /localhost|127\.0\.0\.1|0\.0\.0\.0/.test(baseUrl);
}

function normalizeBaseUrl(baseUrl: string): string {
  return baseUrl.replace(/\/+$/, '').replace(/\/v1$/, '');
}

export async function discoverOllamaModels(
  baseUrl = 'http://127.0.0.1:11434',
): Promise<ModelChoice[]> {
  if (!localOrigin(baseUrl)) return [];

  try {
    const res = await fetch(`${normalizeBaseUrl(baseUrl)}/api/tags`, {
      signal: AbortSignal.timeout(2000),
    });
    if (!res.ok) return [];
    const json = (await res.json()) as {
      models?: { name?: string; model?: string; modified_at?: string }[];
    };

    const names = (json.models ?? [])
      .map((item) => String(item.name ?? item.model ?? '').trim())
      .filter(Boolean)
      .sort((a, b) => a.localeCompare(b));

    return names.map((name) => ({
      id: `ollama:${name}`,
      provider: 'Ollama（本地）',
      label: `${name}（本地发现）`,
      api: 'ollama-native',
      baseUrl: normalizeBaseUrl(baseUrl),
      model: name,
      needsKey: false,
      discovered: true,
    }));
  } catch {
    return [];
  }
}

export async function listModelChoices(): Promise<ModelChoice[]> {
  const builtIns = BUILT_IN_PROVIDERS.flatMap((provider) =>
    provider.models.map((model) => ({
      id: `${provider.id}:${model}`,
      provider: provider.label,
      label: model,
      api: provider.api,
      baseUrl: provider.baseUrl,
      model,
      needsKey: provider.needsKey,
    })),
  );

  const discovered = await discoverOllamaModels();
  const discoveredModels = new Set(discovered.map((item) => item.model));

  return [
    ...discovered,
    ...builtIns.filter(
      (item) => !(item.provider === 'Ollama（本地）' && discoveredModels.has(item.model)),
    ),
  ];
}
