'use client';

import { useActionState } from 'react';
import { useFormStatus } from 'react-dom';
import { refreshWarnings, type RefreshState } from '@/server/book-actions';

function Submit() {
  const { pending } = useFormStatus();
  return (
    <button
      type="submit"
      disabled={pending}
      className="rounded-md border border-zinc-200 px-3 py-1 text-xs text-zinc-600 transition-colors hover:bg-zinc-100 disabled:opacity-50 dark:border-zinc-800 dark:text-zinc-300 dark:hover:bg-zinc-900"
    >
      {pending ? '检查中…' : '重新检查'}
    </button>
  );
}

export function RefreshWarningsButton({ id }: { id: string }) {
  const [state, action] = useActionState<RefreshState, FormData>(refreshWarnings, null);

  return (
    <form action={action} className="flex items-center gap-2">
      <input type="hidden" name="id" value={id} />
      <Submit />
      {state && 'count' in state && (
        <span className="text-xs text-emerald-600 dark:text-emerald-500">
          已检查：{state.count} 条告警
        </span>
      )}
      {state && 'error' in state && (
        <span className="text-xs text-red-600 dark:text-red-400">{state.error}</span>
      )}
    </form>
  );
}
