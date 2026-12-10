'use client';

import { useActionState } from 'react';
import { useFormStatus } from 'react-dom';
import { saveBookMeta, type EditBookState } from '@/server/book-actions';

const inputClass =
  'w-full rounded-md border border-zinc-200 bg-white px-3 py-2 text-sm text-zinc-900 outline-none transition-colors focus:border-zinc-400 dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-100 dark:focus:border-zinc-600';

function SubmitButton() {
  const { pending } = useFormStatus();
  return (
    <button
      type="submit"
      disabled={pending}
      className="self-start rounded-md bg-zinc-900 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-zinc-700 disabled:opacity-50 dark:bg-zinc-100 dark:text-zinc-900 dark:hover:bg-zinc-300"
    >
      {pending ? '保存中…' : '保存'}
    </button>
  );
}

export function BookEditForm({
  id,
  name,
  author,
  volumes,
  ratioMax,
  ratioMin,
}: {
  id: string;
  name: string;
  author: string | null;
  volumes: string[];
  ratioMax: number;
  ratioMin: number;
}) {
  const [state, action] = useActionState<EditBookState, FormData>(saveBookMeta, null);

  return (
    <form action={action} className="flex flex-col gap-4">
      <input type="hidden" name="id" value={id} />

      <div className="flex flex-col gap-1.5">
        <label htmlFor="book-name" className="text-xs text-zinc-500 dark:text-zinc-400">
          书名
        </label>
        <input id="book-name" name="name" defaultValue={name} required className={inputClass} />
      </div>

      <div className="flex flex-col gap-1.5">
        <label htmlFor="book-author" className="text-xs text-zinc-500 dark:text-zinc-400">
          作者
        </label>
        <input
          id="book-author"
          name="author"
          defaultValue={author ?? ''}
          placeholder="留空表示未知"
          className={inputClass}
        />
      </div>

      <div className="flex flex-col gap-1.5">
        <label htmlFor="book-volumes" className="text-xs text-zinc-500 dark:text-zinc-400">
          卷名（一行一个，留空表示不分卷）
        </label>
        <textarea
          id="book-volumes"
          name="volumes"
          defaultValue={volumes.join('\n')}
          rows={4}
          placeholder={'第一卷 起源\n第二卷 混沌'}
          className={`${inputClass} resize-y font-mono`}
        />
        <p className="text-xs leading-6 text-zinc-400 dark:text-zinc-500">
          总卷数按非空行数自动计算。修改卷名不会改变已有章节的所属卷。
        </p>
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <div className="flex flex-col gap-1.5">
          <label htmlFor="ratio-max" className="text-xs text-zinc-500 dark:text-zinc-400">
            压缩率上限（%）
          </label>
          <input
            id="ratio-max"
            name="ratioMax"
            type="number"
            min={1}
            max={100}
            step={1}
            defaultValue={Math.round(ratioMax * 100)}
            className={inputClass}
          />
        </div>
        <div className="flex flex-col gap-1.5">
          <label htmlFor="ratio-min" className="text-xs text-zinc-500 dark:text-zinc-400">
            压缩率下限（%）
          </label>
          <input
            id="ratio-min"
            name="ratioMin"
            type="number"
            min={0}
            max={99}
            step={1}
            defaultValue={Math.round(ratioMin * 100)}
            className={inputClass}
          />
        </div>
      </div>
      <p className="-mt-2 text-xs leading-6 text-zinc-400 dark:text-zinc-500">
        上限必须大于下限，例如上限 40、下限 10：浓缩后不超过原文的 40%，也不建议低于 10%。
      </p>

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
