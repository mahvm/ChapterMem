'use server';

import { revalidatePath } from 'next/cache';
import { completeChat } from './client.ts';
import { getAiSettings, saveAiSettings, type AiSettings } from './settings.ts';

export type SettingsState = { error?: string; ok?: boolean } | null;
export type TestState = { ok: boolean; message: string } | null;

export async function saveAiSettingsAction(
  _prev: SettingsState,
  formData: FormData,
): Promise<SettingsState> {
  const baseUrl = String(formData.get('baseUrl') ?? '').trim();
  const model = String(formData.get('model') ?? '').trim();
  const apiKey = String(formData.get('apiKey') ?? '').trim();
  const clearKey = formData.get('clearKey') === 'on';
  const budgetRaw = String(formData.get('contextBudget') ?? '').trim();

  const existing = await getAiSettings();
  // 留空表示保持原密钥；勾选「清除密钥」才把它清掉
  const finalKey = apiKey !== '' ? apiKey : clearKey ? null : existing.apiKey;

  if (!/^https?:\/\//.test(baseUrl)) return { error: 'Base URL 必须以 http:// 或 https:// 开头' };
  if (!model) return { error: '模型名称不能为空' };

  const contextBudget = Number(budgetRaw);
  if (!Number.isInteger(contextBudget) || contextBudget < 2000 || contextBudget > 2000000) {
    return { error: '上下文预算需在 2000–2000000 之间' };
  }

  const modelContextLimitRaw = String(formData.get('modelContextLimit') ?? '').trim();
  const modelContextLimit = modelContextLimitRaw
    ? Number(modelContextLimitRaw)
    : null;
  if (
    modelContextLimit !== null &&
    (!Number.isInteger(modelContextLimit) || modelContextLimit < 2000 || modelContextLimit > 2000000)
  ) {
    return { error: '模型上下文上限需在 2000–2000000 之间' };
  }
  const modelContextSource = String(formData.get('modelContextSource') ?? 'manual');
  if (!['known', 'probe', 'manual'].includes(modelContextSource)) {
    return { error: '模型上下文来源无效' };
  }

  const maxOutputRaw = String(formData.get('maxOutputTokens') ?? '').trim();
  const maxOutputTokens = Number(maxOutputRaw);
  const unlimited = maxOutputTokens === -1;
  if (
    !Number.isInteger(maxOutputTokens) ||
    (!unlimited && (maxOutputTokens < 256 || maxOutputTokens > 65536))
  ) {
    return { error: '最大输出 token 填 -1 表示不限制，或填 256–65536' };
  }

  const taskThinking = formData.get('taskThinking') === 'on';

  await saveAiSettings({
    baseUrl,
    model,
    apiKey: finalKey,
    contextBudget,
    modelContextLimit,
    modelContextSource: modelContextSource as AiSettings['modelContextSource'],
    maxOutputTokens,
    taskThinking,
  });

  revalidatePath('/settings/ai');
  revalidatePath('/chat');

  return { ok: true };
}

/** 用当前保存的配置发一次极小请求，验证连通性 */
export async function testAiConnection(): Promise<TestState> {
  const settings: AiSettings = await getAiSettings();
  try {
    const reply = await completeChat({
      settings,
      messages: [{ role: 'user', content: '回复两个字：可用' }],
    });
    return { ok: true, message: `连接成功，模型返回：${reply.trim().slice(0, 30) || '(空)'}` };
  } catch (err) {
    return { ok: false, message: err instanceof Error ? err.message : String(err) };
  }
}
