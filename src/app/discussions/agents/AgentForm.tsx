'use client';

import { useActionState } from 'react';
import { useFormStatus } from 'react-dom';
import {
  createAgentAction,
  updateAgentAction,
  type AgentState,
} from '@/server/discussion-actions';
import type { DiscussionAgent } from '@/server/discussions';

const inputClass =
  'w-full rounded-md border border-zinc-200 bg-white px-3 py-2 text-sm text-zinc-900 outline-none transition-colors focus:border-zinc-400 dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-100 dark:focus:border-zinc-600';

function SubmitButton({ label }: { label: string }) {
  const { pending } = useFormStatus();
  return (
    <button
      type="submit"
      disabled={pending}
      className="rounded-md bg-zinc-900 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-zinc-700 disabled:opacity-50 dark:bg-zinc-100 dark:text-zinc-900 dark:hover:bg-zinc-300"
    >
      {pending ? '保存中…' : label}
    </button>
  );
}

export function AgentForm({ agent }: { agent?: DiscussionAgent }) {
  const action = agent ? updateAgentAction : createAgentAction;
  const [state, formAction] = useActionState<AgentState, FormData>(action, null);

  return (
    <form action={formAction} className="flex flex-col gap-3">
      {agent && <input type="hidden" name="id" value={agent.id} />}
      {agent && <input type="hidden" name="existingKey" value={agent.apiKey ?? ''} />}

      <div className="grid gap-3 sm:grid-cols-2">
        <label className="flex flex-col gap-1.5">
          <span className="text-xs text-zinc-500 dark:text-zinc-400">名称（用于 @）</span>
          <input name="name" defaultValue={agent?.name} placeholder="青岚" className={inputClass} />
        </label>
        <label className="flex flex-col gap-1.5">
          <span className="text-xs text-zinc-500 dark:text-zinc-400">模型</span>
          <input
            name="model"
            defaultValue={agent?.model ?? 'deepseek-flash'}
            className={inputClass}
          />
        </label>
      </div>

      <label className="flex flex-col gap-1.5">
        <span className="text-xs text-zinc-500 dark:text-zinc-400">定位 / 人设</span>
        <textarea
          name="description"
          defaultValue={agent?.description}
          rows={3}
          placeholder="从人物动机角度提出意见；不要替用户拍板。"
          className={`${inputClass} resize-y leading-6`}
        />
      </label>

      <label className="flex flex-col gap-1.5">
        <span className="text-xs text-zinc-500 dark:text-zinc-400">接口地址</span>
        <input
          name="baseUrl"
          defaultValue={agent?.baseUrl ?? 'https://api.deepseek.com/v1'}
          className={inputClass}
        />
      </label>

      <label className="flex flex-col gap-1.5">
        <span className="text-xs text-zinc-500 dark:text-zinc-400">
          API 密钥（留空表示保持原值）
        </span>
        <input name="apiKey" type="password" placeholder="留空保持不变" className={inputClass} />
      </label>

      {agent?.apiKey && (
        <label className="flex items-center gap-2 text-xs text-zinc-500 dark:text-zinc-400">
          <input type="checkbox" name="clearKey" className="size-3.5" />
          清除已保存密钥
        </label>
      )}

      <div className="grid gap-3 sm:grid-cols-2">
        <label className="flex flex-col gap-1.5">
          <span className="text-xs text-zinc-500 dark:text-zinc-400">上下文预算</span>
          <input
            name="contextBudget"
            type="number"
            min={2000}
            max={2000000}
            step={1000}
            defaultValue={agent?.contextBudget ?? 24000}
            className={inputClass}
          />
        </label>
        <label className="flex flex-col gap-1.5">
          <span className="text-xs text-zinc-500 dark:text-zinc-400">
            最大输出（-1 不限制）
          </span>
          <input
            name="maxOutputTokens"
            type="number"
            min={-1}
            max={65536}
            defaultValue={agent?.maxOutputTokens ?? -1}
            className={inputClass}
          />
        </label>
      </div>

      <label className="flex items-center gap-2 text-xs text-zinc-500 dark:text-zinc-400">
        <input
          type="checkbox"
          name="thinking"
          defaultChecked={agent?.thinking ?? false}
          className="size-3.5"
        />
        允许思考
      </label>

      <div className="flex items-center gap-3">
        <SubmitButton label={agent ? '保存修改' : '添加智能体'} />
        {state?.error && (
          <span className="text-sm text-red-600 dark:text-red-400">{state.error}</span>
        )}
        {state?.ok && (
          <span className="text-sm text-emerald-600 dark:text-emerald-500">已保存</span>
        )}
      </div>
    </form>
  );
}
