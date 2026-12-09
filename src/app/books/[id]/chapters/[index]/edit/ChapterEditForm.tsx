'use client';

import { useActionState, useState } from 'react';
import { useFormStatus } from 'react-dom';
import { saveChapter, type ChapterEditState } from '@/server/chapter-actions';
import { chapterLabel, type ChapterKind } from '@/server/parse/novel';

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
  number,
  title,
  kind,
}: {
  bookId: string;
  idx: number;
  number: number | null;
  title: string;
  kind: ChapterKind;
}) {
  const [state, action] = useActionState<ChapterEditState, FormData>(saveChapter, null);
  const [numberValue, setNumberValue] = useState(number === null ? '' : String(number));

  const parsed = numberValue.trim() === '' ? null : Number(numberValue);
  const preview = Number.isFinite(parsed as number)
    ? chapterLabel(kind, parsed)
    : chapterLabel(kind, null);

  return (
    <form action={action} className="flex flex-col gap-4">
      <input type="hidden" name="bookId" value={bookId} />
      <input type="hidden" name="idx" value={idx} />

      <div className="flex flex-col gap-1.5">
        <label htmlFor="chapter-number" className="text-xs text-zinc-500 dark:text-zinc-400">
          编号（作者写的章号；留空表示无编号）
        </label>
        <input
          id="chapter-number"
          name="number"
          value={numberValue}
          onChange={(event) => setNumberValue(event.target.value)}
          inputMode="numeric"
          placeholder="12"
          className={inputClass}
        />
        <p className="text-xs text-zinc-400 dark:text-zinc-500">
          列表中将显示为 <span className="font-medium text-zinc-600 dark:text-zinc-300">{preview}</span>
        </p>
      </div>

      <div className="flex flex-col gap-1.5">
        <label htmlFor="chapter-title" className="text-xs text-zinc-500 dark:text-zinc-400">
          章名
        </label>
        <input id="chapter-title" name="title" defaultValue={title} className={inputClass} />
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
