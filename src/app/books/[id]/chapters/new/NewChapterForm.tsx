'use client';

import { useActionState, useState } from 'react';
import { useFormStatus } from 'react-dom';
import { createChapterAction, type ChapterCreateState } from '@/server/chapter-actions';
import { chapterLabel, type ChapterKind } from '@/server/parse/novel';

const KINDS: { value: ChapterKind; label: string }[] = [
  { value: 'chapter', label: '正文（显示为「第N章」）' },
  { value: '番外', label: '番外' },
  { value: '序章', label: '序章' },
  { value: '楔子', label: '楔子' },
  { value: '尾声', label: '尾声' },
];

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
      {pending ? '创建中…' : '创建章节'}
    </button>
  );
}

export function NewChapterForm({
  bookId,
  defaultIdx,
  defaultNumber,
}: {
  bookId: string;
  defaultIdx: number;
  defaultNumber: number;
}) {
  const [state, action] = useActionState<ChapterCreateState, FormData>(
    createChapterAction,
    null,
  );
  const [kind, setKind] = useState<ChapterKind>('chapter');
  const [numberValue, setNumberValue] = useState(String(defaultNumber));

  const parsed = numberValue.trim() === '' ? null : Number(numberValue);
  const validNumber = parsed !== null && Number.isInteger(parsed) ? parsed : null;
  const preview = chapterLabel(kind, validNumber);

  return (
    <form action={action} className="flex flex-col gap-4">
      <input type="hidden" name="bookId" value={bookId} />

      <div className="grid gap-4 sm:grid-cols-2">
        <div className="flex flex-col gap-1.5">
          <label htmlFor="new-idx" className="text-xs text-zinc-500 dark:text-zinc-400">
            位置（第几章，可手填）
          </label>
          <input
            id="new-idx"
            name="idx"
            type="number"
            min={1}
            defaultValue={defaultIdx}
            className={inputClass}
          />
          <p className="text-xs leading-6 text-zinc-400 dark:text-zinc-500">
            填写已有位置时，该位置及之后的章节依次后移一位。
          </p>
        </div>

        <div className="flex flex-col gap-1.5">
          <label htmlFor="new-number" className="text-xs text-zinc-500 dark:text-zinc-400">
            编号（作者写的章号，可手填）
          </label>
          <input
            id="new-number"
            name="number"
            value={numberValue}
            onChange={(event) => setNumberValue(event.target.value)}
            inputMode="numeric"
            placeholder="留空表示无编号"
            className={inputClass}
          />
          <p className="text-xs leading-6 text-zinc-400 dark:text-zinc-500">
            列表中显示为{' '}
            <span className="font-medium text-zinc-600 dark:text-zinc-300">{preview}</span>
          </p>
        </div>
      </div>

      <div className="flex flex-col gap-1.5">
        <label htmlFor="new-kind" className="text-xs text-zinc-500 dark:text-zinc-400">
          类型
        </label>
        <select
          id="new-kind"
          name="kind"
          value={kind}
          onChange={(event) => setKind(event.target.value as ChapterKind)}
          className={inputClass}
        >
          {KINDS.map((item) => (
            <option key={item.value} value={item.value}>
              {item.label}
            </option>
          ))}
        </select>
      </div>

      <div className="flex flex-col gap-1.5">
        <label htmlFor="new-title" className="text-xs text-zinc-500 dark:text-zinc-400">
          章名
        </label>
        <input id="new-title" name="title" placeholder="章节标题" className={inputClass} />
      </div>

      <div className="flex flex-col gap-1.5">
        <label htmlFor="new-body" className="text-xs text-zinc-500 dark:text-zinc-400">
          正文
        </label>
        <textarea
          id="new-body"
          name="body"
          rows={12}
          placeholder="段落之间用换行分隔"
          className={`${inputClass} resize-y leading-7`}
        />
      </div>

      <div className="flex items-center gap-4">
        <SubmitButton />
        {state?.error && (
          <span className="text-sm text-red-600 dark:text-red-400">{state.error}</span>
        )}
      </div>
    </form>
  );
}
