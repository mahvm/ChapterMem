'use server';

import { revalidatePath } from 'next/cache';
import {
  getDefaultAgentSettings,
  saveDefaultAgentSettings,
  setDefaultAgentId,
} from '@/server/discussions';

export type SettingsState = { error?: string; ok?: boolean } | null;

export async function saveDefaultAgentSettingsAction(
  _prev: SettingsState,
  formData: FormData,
): Promise<SettingsState> {
  const apiRaw = String(formData.get('api') ?? 'auto').trim();
  const api =
    apiRaw === 'openai-completions' ||
    apiRaw === 'anthropic-messages' ||
    apiRaw === 'ollama-native'
      ? apiRaw
      : 'auto';
  const baseUrl = String(formData.get('baseUrl') ?? '').trim();
  const model = String(formData.get('model') ?? '').trim();
  const apiKeyInput = String(formData.get('apiKey') ?? '').trim();
  const clearApiKey = formData.get('clearApiKey') === 'on';
  const contextBudget = Number(formData.get('contextBudget'));
  const maxOutputTokens = Number(formData.get('maxOutputTokens'));
  const taskThinking = formData.get('taskThinking') === 'on';

  if (!baseUrl || !model) return { error: '接口地址和模型名不能为空' };
  try {
    const url = new URL(baseUrl);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') {
      return { error: '接口地址只支持 http / https' };
    }
  } catch {
    return { error: '接口地址格式无效' };
  }

  if (!Number.isFinite(contextBudget) || contextBudget < 1000 || contextBudget > 10_000_000) {
    return { error: '上下文预算需在 1000–10000000 之间' };
  }
  if (
    !Number.isFinite(maxOutputTokens) ||
    (maxOutputTokens !== -1 && (maxOutputTokens < 1 || maxOutputTokens > 1_000_000))
  ) {
    return { error: '单次输出上限需为 -1 或 1–1000000' };
  }

  const previous = await getDefaultAgentSettings();
  const apiKey = clearApiKey ? null : apiKeyInput || previous.apiKey;

  await saveDefaultAgentSettings({
    api,
    baseUrl,
    model,
    apiKey,
    contextBudget: Math.floor(contextBudget),
    modelContextLimit: previous.modelContextLimit,
    modelContextSource: previous.modelContextSource,
    maxOutputTokens: Math.floor(maxOutputTokens),
    taskThinking,
  });

  revalidatePath('/settings');
  revalidatePath('/chat');
  revalidatePath('/discussions');
  return { ok: true };
}

export async function setDefaultAgentAction(formData: FormData): Promise<void> {
  const agentId = String(formData.get('agentId') ?? '').trim();
  if (!agentId) return;
  await setDefaultAgentId(agentId);
  revalidatePath('/settings');
  revalidatePath('/chat');
}
