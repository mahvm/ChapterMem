'use client';

import { useActionState, useState, useTransition } from 'react';
import { useFormStatus } from 'react-dom';
import {
  saveAiSettingsAction,
  testAiConnection,
  type SettingsState,
  type TestState,
} from '@/server/ai/actions';
import type { ProviderPreset } from '@/server/ai/settings';

const inputClass =
  'w-full rounded-md border border-zinc-200 bg-white px-3 py-2 text-sm text-zinc-900 outline-none transition-colors focus:border-zinc-400 dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-100 dark:focus:border-zinc-600';

function SubmitButton() {
  const { pending } = useFormStatus();
  return (
    <button
      type="submit"
      disabled={pending}
      className="rounded-md bg-zinc-900 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-zinc-700 disabled:opacity-50 dark:bg-zinc-100 dark:text-zinc-900 dark:hover:bg-zinc-300"
    >
      {pending ? '保存中…' : '保存配置'}
    </button>
  );
}

export function AiSettingsForm({
  presets,
  initial,
  hasKey,
}: {
  presets: ProviderPreset[];
  initial: {
    baseUrl: string;
    model: string;
    contextBudget: number;
    maxOutputTokens: number;
    taskThinking: boolean;
  };
  hasKey: boolean;
}) {
  const [state, action] = useActionState<SettingsState, FormData>(
    saveAiSettingsAction,
    null,
  );
  const [baseUrl, setBaseUrl] = useState(initial.baseUrl);
  const [model, setModel] = useState(initial.model);
  const [test, setTest] = useState<TestState>(null);
  const [testing, startTest] = useTransition();

  const applyPreset = (id: string) => {
    const preset = presets.find((p) => p.id === id);
    if (!preset) return;
    setBaseUrl(preset.baseUrl);
    setModel(preset.model);
  };

  return (
    <div className="flex flex-col gap-6">
      <form action={action} className="flex flex-col gap-4">
        <div className="flex flex-col gap-1.5">
          <label htmlFor="preset" className="text-xs text-zinc-500 dark:text-zinc-400">
            服务商预设（选择后自动填入地址与模型，仍可手改）
          </label>
          <select
            id="preset"
            defaultValue=""
            onChange={(event) => applyPreset(event.target.value)}
            className={inputClass}
          >
            <option value="">— 自定义 / 保持当前 —</option>
            {presets.map((preset) => (
              <option key={preset.id} value={preset.id}>
                {preset.label}
              </option>
            ))}
          </select>
        </div>

        <div className="flex flex-col gap-1.5">
          <label htmlFor="baseUrl" className="text-xs text-zinc-500 dark:text-zinc-400">
            Base URL（OpenAI 兼容接口，需包含 /v1）
          </label>
          <input
            id="baseUrl"
            name="baseUrl"
            value={baseUrl}
            onChange={(event) => setBaseUrl(event.target.value)}
            required
            className={inputClass}
          />
        </div>

        <div className="flex flex-col gap-1.5">
          <label htmlFor="model" className="text-xs text-zinc-500 dark:text-zinc-400">
            模型名称
          </label>
          <input
            id="model"
            name="model"
            value={model}
            onChange={(event) => setModel(event.target.value)}
            required
            className={inputClass}
          />
        </div>

        <div className="flex flex-col gap-1.5">
          <label htmlFor="apiKey" className="text-xs text-zinc-500 dark:text-zinc-400">
            API Key
            {hasKey && (
              <span className="ml-2 text-emerald-600 dark:text-emerald-500">已保存</span>
            )}
          </label>
          <input
            id="apiKey"
            name="apiKey"
            type="password"
            autoComplete="off"
            placeholder={hasKey ? '留空则不修改' : '本地 Ollama 通常不需要填'}
            className={inputClass}
          />
          {hasKey && (
            <label className="flex items-center gap-2 text-xs text-zinc-500 dark:text-zinc-400">
              <input type="checkbox" name="clearKey" className="size-3.5" />
              清除已保存的密钥
            </label>
          )}
        </div>

        <div className="flex flex-col gap-1.5">
          <label htmlFor="contextBudget" className="text-xs text-zinc-500 dark:text-zinc-400">
            上下文预算（token），超出后自动滚动压缩
          </label>
          <input
            id="contextBudget"
            name="contextBudget"
            type="number"
            min={2000}
            max={2000000}
            step={1000}
            defaultValue={initial.contextBudget}
            className={inputClass}
          />
          <p className="text-xs leading-6 text-zinc-400 dark:text-zinc-500">
            支持到 2000000，按你的模型窗口填写；1M 上下文可填 1000000。
          </p>
        </div>

        <div className="flex flex-col gap-1.5">
          <label htmlFor="maxOutputTokens" className="text-xs text-zinc-500 dark:text-zinc-400">
            最大输出 token（含思考内容）
          </label>
          <input
            id="maxOutputTokens"
            name="maxOutputTokens"
            type="number"
            max={65536}
            step={1024}
            defaultValue={initial.maxOutputTokens}
            className={inputClass}
          />
          <p className="text-xs leading-6 text-zinc-400 dark:text-zinc-500">
            填 <code className="rounded bg-black/[.06] px-1 dark:bg-white/[.08]">-1</code>{' '}
            表示不限制，由模型自己决定何时结束（推荐）。填正数则强制上限，思考型模型会把思考也算进这个额度，容易把正文挤掉。
          </p>
        </div>

        <label className="flex items-start gap-2 rounded-md border border-zinc-200 px-3 py-2.5 dark:border-zinc-800">
          <input
            type="checkbox"
            name="taskThinking"
            defaultChecked={initial.taskThinking}
            className="mt-1 size-3.5"
          />
          <span className="text-xs leading-6 text-zinc-600 dark:text-zinc-300">
            章节浓缩 / 上下文摘要等内部任务也使用思考模式
            <span className="mt-0.5 block text-zinc-400 dark:text-zinc-500">
              关闭（推荐）：直接产出结果，速度快；开启：质量可能更好，但耗时和费用明显增加。
            </span>
          </span>
        </label>

        <div className="flex items-center gap-4">
          <SubmitButton />
          {state?.error && (
            <span className="text-sm text-red-600 dark:text-red-400">{state.error}</span>
          )}
          {state?.ok && (
            <span className="text-sm text-emerald-600 dark:text-emerald-500">已保存</span>
          )}
        </div>
      </form>

      <div className="border-t border-zinc-200 pt-4 dark:border-zinc-800">
        <button
          type="button"
          disabled={testing}
          onClick={() =>
            startTest(async () => {
              setTest(await testAiConnection());
            })
          }
          className="rounded-md border border-zinc-200 px-4 py-2 text-sm text-zinc-600 transition-colors hover:bg-zinc-100 disabled:opacity-50 dark:border-zinc-800 dark:text-zinc-300 dark:hover:bg-zinc-900"
        >
          {testing ? '测试中…' : '测试连接（使用已保存的配置）'}
        </button>
        {test && (
          <p
            className={`mt-2 text-xs ${
              test.ok ? 'text-emerald-600 dark:text-emerald-500' : 'text-red-600 dark:text-red-400'
            }`}
          >
            {test.message}
          </p>
        )}
      </div>
    </div>
  );
}
