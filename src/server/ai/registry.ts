import type { ProviderAdapter, ProviderApi } from './types.ts';
import { openAICompatibleAdapter } from './providers/openai-compatible.ts';
import { ollamaNativeAdapter } from './providers/ollama-native.ts';
import { anthropicAdapter } from './providers/anthropic.ts';

const adapters = new Map<ProviderApi, ProviderAdapter>([
  [openAICompatibleAdapter.api, openAICompatibleAdapter],
  [ollamaNativeAdapter.api, ollamaNativeAdapter],
  [anthropicAdapter.api, anthropicAdapter],
]);

export function resolveAdapter(api: ProviderApi): ProviderAdapter {
  const adapter = adapters.get(api);
  if (!adapter) throw new Error(`未知模型 API 协议：${api}`);
  return adapter;
}
