'use client';

import { useActionState } from 'react';
import { useFormStatus } from 'react-dom';
import { createWorkAction, type CreateWorkState } from '@/server/book-actions';

function SubmitButton() {
  const { pending } = useFormStatus();
  return (
    <button
      type="submit"
      disabled={pending}
      className="rounded-lg bg-zinc-900 px-4 py-2 text-xs font-medium text-white transition-colors hover:bg-zinc-700 disabled:opacity-50 dark:bg-zinc-100 dark:text-zinc-900 dark:hover:bg-zinc-300"
    >
      {pending ? '创建中…' : '创建并开始写作'}
    </button>
  );
}

const inputClass =
  'w-full rounded-lg border border-zinc-200 bg-white px-3 py-2 text-sm outline-none transition-colors focus:border-zinc-400 dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-100';

export function NewWorkForm() {
  const [state, action] = useActionState<CreateWorkState, FormData>(createWorkAction, null);

  return (
    <form action={action} className="flex flex-col gap-4">
      <label className="flex flex-col gap-1.5">
        <span className="text-xs text-zinc-500 dark:text-zinc-400">书名</span>
        <input
          name="name"
          required
          maxLength={100}
          placeholder="例如：长夜行舟"
          className={inputClass}
        />
      </label>

      <label className="flex flex-col gap-1.5">
        <span className="text-xs text-zinc-500 dark:text-zinc-400">作者</span>
        <input
          name="author"
          maxLength={50}
          placeholder="可留空"
          className={inputClass}
        />
      </label>

      <label className="flex flex-col gap-1.5">
        <span className="text-xs text-zinc-500 dark:text-zinc-400">简介</span>
        <textarea
          name="intro"
          rows={5}
          maxLength={500}
          placeholder="写几句话，记下这部作品最初的方向。"
          className={`${inputClass} resize-none leading-7`}
        />
      </label>

      {state?.error && (
        <p className="text-xs text-red-600 dark:text-red-400">{state.error}</p>
      )}

      <div className="flex items-center gap-3">
        <SubmitButton />
        <p className="text-[11px] leading-5 text-zinc-400 dark:text-zinc-500">
          创建后会生成"第一卷"和"第1章"，直接进入写作页。
        </p>
      </div>
    </form>
  );
}
