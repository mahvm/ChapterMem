import type { ProviderApi } from './types.ts';

export type AiApiMode = ProviderApi | 'auto';

export interface AiSettings {
  api?: AiApiMode;
  baseUrl: string;
  model: string;
  apiKey: string | null;
  /** 上下文预算（token），超出后触发压缩 */
  contextBudget: number;
  /** 探测或已知的模型上下文上限 */
  modelContextLimit?: number | null;
  /** 上下文上限来源 */
  modelContextSource?: 'known' | 'probe' | 'manual';
  /** 单次生成的最大输出 token（含思考内容） */
  maxOutputTokens: number;
  /** 内部任务（章节浓缩、上下文摘要）是否使用思考模式 */
  taskThinking: boolean;
}

export interface ProviderPreset {
  id: string;
  label: string;
  baseUrl: string;
  model: string;
  needsKey: boolean;
}

/** 常见服务商预设，全部走 OpenAI 兼容协议 */
export const PROVIDER_PRESETS: ProviderPreset[] = [
  {
    id: 'ollama',
    label: 'Ollama（本地）',
    baseUrl: 'http://127.0.0.1:11434/v1',
    model: 'qwen2.5:7b',
    needsKey: false,
  },
  {
    id: 'deepseek',
    label: 'DeepSeek',
    baseUrl: 'https://api.deepseek.com/v1',
    model: 'deepseek-chat',
    needsKey: true,
  },
  {
    id: 'openai',
    label: 'OpenAI',
    baseUrl: 'https://api.openai.com/v1',
    model: 'gpt-4o-mini',
    needsKey: true,
  },
  {
    id: 'dashscope',
    label: '阿里通义（DashScope）',
    baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
    model: 'qwen-plus',
    needsKey: true,
  },
  {
    id: 'moonshot',
    label: 'Kimi（Moonshot）',
    baseUrl: 'https://api.moonshot.cn/v1',
    model: 'moonshot-v1-8k',
    needsKey: true,
  },
];

export const DEFAULT_AI_SETTINGS: AiSettings = {
  api: 'auto',
  baseUrl: PROVIDER_PRESETS[0].baseUrl,
  model: PROVIDER_PRESETS[0].model,
  apiKey: null,
  contextBudget: 24000,
  modelContextLimit: null,
  modelContextSource: 'manual',
  maxOutputTokens: -1,
  taskThinking: false,
};
