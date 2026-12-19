'use client';

import { useActionState, useEffect, useState } from 'react';
import { useFormStatus } from 'react-dom';
import {
  saveDefaultAgentSettingsAction,
  type SettingsState,
} from './settings-actions';

type Preset = {
  id: string;
  label: string;
  baseUrl: string;
  model: string;
  needsKey: boolean;
};

type ModelChoice = {
  id: string;
  provider: string;
  label: string;
  api: 'auto' | 'openai-completions' | 'anthropic-messages' | 'ollama-native';
  baseUrl: string;
  model: string;
  needsKey: boolean;
  discovered?: boolean;
};

type ApiMode = ModelChoice['api'];

function SubmitButton() {
  const { pending } = useFormStatus();
  return (
    <button
      type="submit"
      disabled={pending}
      className="rounded-lg bg-zinc-900 px-4 py-2 text-xs font-medium text-white transition-colors hover:bg-zinc-700 disabled:opacity-50 dark:bg-zinc-100 dark:text-zinc-900 dark:hover:bg-zinc-300"
    >
      {pending ? '保存中…' : '保存设置'}
    </button>
  );
}

const inputClass =
  'w-full rounded-lg border border-zinc-200 bg-transparent px-3 py-2 text-sm outline-none transition-colors focus:border-zinc-400 dark:border-zinc-800';

export function AiSettingsForm({
  api = 'auto',
  baseUrl,
  model,
  hasApiKey,
  contextBudget,
  maxOutputTokens,
  taskThinking,
  presets,
}: {
  api?: ApiMode;
  baseUrl: string;
  model: string;
  hasApiKey: boolean;
  contextBudget: number;
  maxOutputTokens: number;
  taskThinking: boolean;
  presets: Preset[];
}) {
  const [state, action] = useActionState<SettingsState, FormData>(
    saveDefaultAgentSettingsAction,
    null,
  );
  const [presetId, setPresetId] = useState('');
  const [currentApi, setCurrentApi] = useState<ApiMode>(api ?? 'auto');
  const [currentBaseUrl, setCurrentBaseUrl] = useState(baseUrl);
  const [currentModel, setCurrentModel] = useState(model);
  const [clearApiKey, setClearApiKey] = useState(false);
  const [modelChoices, setModelChoices] = useState<ModelChoice[]>([]);
  const [loadingModels, setLoadingModels] = useState(true);
  const [catalogError, setCatalogError] = useState('');

  const loadModels = async () => {
    setLoadingModels(true);
    setCatalogError('');
    try {
      const res = await fetch('/api/model-catalog', { cache: 'no-store' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = (await res.json()) as { choices?: ModelChoice[] };
      setModelChoices(data.choices ?? []);
    } catch (error) {
      setCatalogError(error instanceof Error ? error.message : String(error));
      setModelChoices([]);
    } finally {
      setLoadingModels(false);
    }
  };

  useEffect(() => {
    void loadModels();
  }, []);

  const applyPreset = (id: string) => {
    setPresetId(id);
    const preset = presets.find((item) => item.id === id);
    if (!preset) return;
    setCurrentBaseUrl(preset.baseUrl);
    setCurrentModel(preset.model);
  };

  return (
    <form action={action} className="flex flex-col gap-5">
      <label className="flex flex-col gap-1.5">
        <span className="text-xs text-zinc-500 dark:text-zinc-400">模型 API 协议</span>
        <select
          name="api"
          value={currentApi}
          onChange={(event) => setCurrentApi(event.target.value as ApiMode)}
          className={inputClass}
        >
          <option value="auto">自动探测（兼容旧配置）</option>
          <option value="openai-completions">OpenAI Completions（/v1/chat/completions）</option>
          <option value="anthropic-messages">Anthropic Messages（/anthropic/v1/messages）</option>
          <option value="ollama-native">Ollama Native（/api/chat）</option>
        </select>
      </label>

      <label className="flex flex-col gap-1.5">
        <div className="flex items-center justify-between gap-3">
          <span className="text-xs text-zinc-500 dark:text-zinc-400">模型目录</span>
          <button
            type="button"
            onClick={() => void loadModels()}
            disabled={loadingModels}
            className="text-[11px] text-zinc-400 underline-offset-2 hover:underline disabled:opacity-50"
          >
            {loadingModels ? '发现中…' : '重新发现'}
          </button>
        </div>
        <select
          value=""
          onChange={(event) => {
            const choice = modelChoices.find((item) => item.id === event.target.value);
            if (!choice) return;
            setCurrentApi(choice.api);
            setCurrentBaseUrl(choice.baseUrl);
            setCurrentModel(choice.model);
            setPresetId('');
          }}
          className={inputClass}
          disabled={loadingModels || modelChoices.length === 0}
        >
          <option value="">
            {loadingModels
              ? '正在发现本地模型…'
              : modelChoices.length === 0
                ? '未发现模型'
                : '选择内置模型或本地已安装模型'}
          </option>
          {[...new Set(modelChoices.map((item) => item.provider))].map((provider) => (
            <optgroup key={provider} label={provider}>
              {modelChoices
                .filter((item) => item.provider === provider)
                .map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.label}
                    {item.discovered ? ' · 已发现' : ''}
                  </option>
                ))}
            </optgroup>
          ))}
        </select>
        {catalogError ? (
          <span className="text-[11px] text-red-500">模型发现失败：{catalogError}</span>
        ) : (
          <span className="text-[11px] text-zinc-400">
            本地 Ollama 会自动发现；云端服务使用内置目录。
          </span>
        )}
      </label>

      <label className="flex flex-col gap-1.5">
        <span className="text-xs text-zinc-500 dark:text-zinc-400">服务商预设</span>
        <select
          value={presetId}
          onChange={(event) => applyPreset(event.target.value)}
          className={inputClass}
        >
          <option value="">自定义</option>
          {presets.map((preset) => (
            <option key={preset.id} value={preset.id}>
              {preset.label}
            </option>
          ))}
        </select>
      </label>

      <div className="grid gap-4 sm:grid-cols-2">
        <label className="flex flex-col gap-1.5">
          <span className="text-xs text-zinc-500 dark:text-zinc-400">接口地址</span>
          <input
            name="baseUrl"
            value={currentBaseUrl}
            onChange={(event) => {
              setCurrentBaseUrl(event.target.value);
              setPresetId('');
            }}
            placeholder="https://api.example.com/v1"
            className={inputClass}
            required
          />
        </label>
        <label className="flex flex-col gap-1.5">
          <span className="text-xs text-zinc-500 dark:text-zinc-400">模型名</span>
          <input
            name="model"
            value={currentModel}
            onChange={(event) => {
              setCurrentModel(event.target.value);
              setPresetId('');
            }}
            placeholder="模型 ID"
            className={inputClass}
            required
          />
        </label>
      </div>

      <label className="flex flex-col gap-1.5">
        <span className="text-xs text-zinc-500 dark:text-zinc-400">
          API Key {hasApiKey ? '（已设置，留空表示不修改）' : ''}
        </span>
        <input
          name="apiKey"
          type="password"
          autoComplete="new-password"
          placeholder={hasApiKey ? '留空保持原密钥' : '本地模型可留空'}
          className={inputClass}
          disabled={clearApiKey}
        />
      </label>

      <label className="flex items-center gap-2 text-xs text-zinc-500 dark:text-zinc-400">
        <input
          name="clearApiKey"
          type="checkbox"
          checked={clearApiKey}
          onChange={(event) => setClearApiKey(event.target.checked)}
          className="size-3.5"
        />
        清除已保存的 API Key
      </label>

      <div className="grid gap-4 sm:grid-cols-2">
        <label className="flex flex-col gap-1.5">
          <span className="text-xs text-zinc-500 dark:text-zinc-400">上下文预算（token）</span>
          <input
            name="contextBudget"
            type="number"
            min={1000}
            max={10000000}
            defaultValue={contextBudget}
            className={inputClass}
          />
        </label>
        <label className="flex flex-col gap-1.5">
          <span className="text-xs text-zinc-500 dark:text-zinc-400">
            单次输出上限（-1 表示不限制）
          </span>
          <input
            name="maxOutputTokens"
            type="number"
            min={-1}
            max={1000000}
            defaultValue={maxOutputTokens}
            className={inputClass}
          />
        </label>
      </div>

      <label className="flex items-center gap-2 text-xs text-zinc-500 dark:text-zinc-400">
        <input
          name="taskThinking"
          type="checkbox"
          defaultChecked={taskThinking}
          className="size-3.5"
        />
        内部任务启用思考（浓缩 / 摘要会更慢）
      </label>

      <div className="flex flex-wrap items-center gap-3">
        <SubmitButton />
        <span className="text-[11px] text-zinc-400">
          所有密钥只保存在本机 SQLite 数据库，不上传服务器。
        </span>
      </div>

      {state?.error && (
        <p className="text-xs text-red-600 dark:text-red-400">{state.error}</p>
      )}
      {state?.ok && (
        <p className="text-xs text-emerald-600 dark:text-emerald-400">设置已保存</p>
      )}
    </form>
  );
}
