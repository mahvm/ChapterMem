'use client';

import { useActionState } from 'react';
import { useFormStatus } from 'react-dom';
import { saveChapter, type ChapterEditState } from '@/server/chapter-actions';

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
      {pending ? '保存中…' : '保存修改'}
    </button>
  );
}

export function ChapterEditForm({
  bookId,
  idx,
  label,
  number,
  title,
}: {
  bookId: string;
  idx: number;
  label: string;
  number: number | null;
  title: string;
}) {
  const [state, action] = useActionState<ChapterEditState, FormData>(saveChapter, null);

  return (
    <form action={action} className="flex flex-col gap-4">
      <input type="hidden" name="bookId" value={bookId} />
      <input type="hidden" name="idx" value={idx} />

      <div className="flex flex-col gap-1.5">
        <label htmlFor="chapter-label" className="text-xs text-zinc-500 dark:text-zinc-400">
          章节标记（原文写法，如「第12章」「第十二章」「番外2」）
        </label>
        <input
          id="chapter-label"
          name="label"
          defaultValue={label}
          required
          className={inputClass}
        />
      </div>

      <div className="flex flex-col gap-1.5">
        <label htmlFor="chapter-number" className="text-xs text-zinc-500 dark:text-zinc-400">
          编号（整数，用于排序与核对；留空表示无编号）
        </label>
        <input
          id="chapter-number"
          name="number"
          defaultValue={number ?? ''}
          inputMode="numeric"
          placeholder="12"
          className={inputClass}
        />
      </div>

      <div className="flex flex-col gap-1.5">
        <label htmlFor="chapter-title" className="text-xs text-zinc-500 dark:text-zinc-400">
          章名
        </label>
        <input
          id="chapter-title"
          name="title"
          defaultValue={title}
          className={inputClass}
        />
      </div>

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
  );
}
