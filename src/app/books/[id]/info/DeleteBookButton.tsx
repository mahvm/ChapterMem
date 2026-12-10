'use client';

import { useState } from 'react';
import { useFormStatus } from 'react-dom';
import { removeBook } from '@/server/book-actions';

function ConfirmButton() {
  const { pending } = useFormStatus();
  return (
    <button
      type="submit"
      disabled={pending}
      className="rounded-md bg-red-600 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-red-700 disabled:opacity-50"
    >
      {pending ? '删除中…' : '确认删除'}
    </button>
  );
}

export function DeleteBookButton({
  bookId,
  bookName,
}: {
  bookId: string;
  bookName: string;
}) {
  const [armed, setArmed] = useState(false);

  if (!armed) {
    return (
      <button
        type="button"
        onClick={() => setArmed(true)}
        className="rounded-md border border-red-200 px-4 py-2 text-sm text-red-600 transition-colors hover:bg-red-50 dark:border-red-900 dark:text-red-400 dark:hover:bg-red-950"
      >
        删除本书
      </button>
    );
  }

  return (
    <form action={removeBook} className="flex flex-wrap items-center gap-3">
      <input type="hidden" name="id" value={bookId} />
      <span className="text-xs text-red-600 dark:text-red-400">
        将删除《{bookName}》及其全部章节，无法恢复
      </span>
      <ConfirmButton />
      <button
        type="button"
        onClick={() => setArmed(false)}
        className="rounded-md border border-zinc-200 px-4 py-2 text-sm text-zinc-600 transition-colors hover:bg-zinc-100 dark:border-zinc-800 dark:text-zinc-300 dark:hover:bg-zinc-900"
      >
        取消
      </button>
    </form>
  );
}
