import { cache } from 'react';
import { getDb, nowIso } from '../db.ts';
import { writeSql } from '../db-writer.ts';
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
  /** 单次生成的最大输出 token（含思考内容），太小会导致正文被截断 */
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

const DEFAULTS: AiSettings = {
  api: 'auto',
  baseUrl: PROVIDER_PRESETS[0].baseUrl,
  model: PROVIDER_PRESETS[0].model,
  apiKey: null,
  contextBudget: 24000,
  /** -1 表示不限制，由模型自己决定何时结束 */
  maxOutputTokens: -1,
  /** 默认关闭：浓缩/摘要属于执行型任务，思考会显著变慢 */
  taskThinking: false,
};

function normalizeApiMode(value: unknown): AiApiMode {
  if (
    value === 'openai-completions' ||
    value === 'anthropic-messages' ||
    value === 'ollama-native'
  ) {
    return value;
  }
  return 'auto';
}

function ensureTable(): void {
  getDb().exec(`
    CREATE TABLE IF NOT EXISTS ai_settings (
      id             INTEGER PRIMARY KEY CHECK (id = 1),
      api            TEXT NOT NULL DEFAULT 'auto',
      base_url       TEXT NOT NULL,
      model          TEXT NOT NULL,
      api_key        TEXT,
      context_budget INTEGER NOT NULL DEFAULT 24000,
      model_context_limit INTEGER,
      model_context_source TEXT NOT NULL DEFAULT 'manual',
      max_output_tokens INTEGER NOT NULL DEFAULT -1,
      task_thinking  INTEGER NOT NULL DEFAULT 0,
      updated_at     TEXT NOT NULL
    );
  `);

  // 老库补列：输出上限改为可配置
  const columns = getDb().prepare('PRAGMA table_info(ai_settings)').all() as {
    name: string;
  }[];
  if (!columns.some((c) => c.name === 'api')) {
    getDb().exec("ALTER TABLE ai_settings ADD COLUMN api TEXT NOT NULL DEFAULT 'auto'");
  }
  if (!columns.some((c) => c.name === 'max_output_tokens')) {
    getDb().exec(
      'ALTER TABLE ai_settings ADD COLUMN max_output_tokens INTEGER NOT NULL DEFAULT -1',
    );
  }
  if (!columns.some((c) => c.name === 'task_thinking')) {
    getDb().exec(
      'ALTER TABLE ai_settings ADD COLUMN task_thinking INTEGER NOT NULL DEFAULT 0',
    );
  }
  if (!columns.some((c) => c.name === 'model_context_limit')) {
    getDb().exec('ALTER TABLE ai_settings ADD COLUMN model_context_limit INTEGER');
  }
  if (!columns.some((c) => c.name === 'model_context_source')) {
    getDb().exec(
      "ALTER TABLE ai_settings ADD COLUMN model_context_source TEXT NOT NULL DEFAULT 'manual'",
    );
  }
}

export const getAiSettings = cache(async (): Promise<AiSettings> => {
  ensureTable();
  const row = getDb().prepare('SELECT * FROM ai_settings WHERE id = 1').get() as
    | Record<string, unknown>
    | undefined;

  if (!row) return { ...DEFAULTS };

  return {
    api: normalizeApiMode(row.api),
    baseUrl: String(row.base_url),
    model: String(row.model),
    apiKey: row.api_key === null ? null : String(row.api_key),
    contextBudget: Number(row.context_budget),
    modelContextLimit:
      row.model_context_limit === null || row.model_context_limit === undefined
        ? null
        : Number(row.model_context_limit),
    modelContextSource: String(row.model_context_source ?? 'manual') as AiSettings['modelContextSource'],
    maxOutputTokens: Number(row.max_output_tokens ?? -1),
    taskThinking: Number(row.task_thinking ?? 0) === 1,
  };
});

export async function saveAiSettings(input: AiSettings): Promise<void> {
  ensureTable();
  await writeSql(
    `INSERT INTO ai_settings
       (id, api, base_url, model, api_key, context_budget,
        model_context_limit, model_context_source,
        max_output_tokens, task_thinking, updated_at)
     VALUES (1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET
       api = excluded.api,
       base_url = excluded.base_url,
       model = excluded.model,
       api_key = excluded.api_key,
       context_budget = excluded.context_budget,
       model_context_limit = excluded.model_context_limit,
       model_context_source = excluded.model_context_source,
       max_output_tokens = excluded.max_output_tokens,
       task_thinking = excluded.task_thinking,
       updated_at = excluded.updated_at`,
    [
      normalizeApiMode(input.api),
      input.baseUrl,
      input.model,
      input.apiKey,
      input.contextBudget,
      input.modelContextLimit ?? null,
      input.modelContextSource ?? 'manual',
      input.maxOutputTokens,
      input.taskThinking ? 1 : 0,
      nowIso(),
    ],
  );
}
