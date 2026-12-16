'use client';

import { useActionState } from 'react';
import { useFormStatus } from 'react-dom';
import {
  saveTargets,
  type TargetsState,
} from '@/server/writing-stats-actions';

function SubmitButton() {
  const { pending } = useFormStatus();
  return (
    <button
      type="submit"
      disabled={pending}
      className="w-full rounded-lg bg-zinc-900 px-3 py-2 text-xs font-medium text-white transition-colors hover:bg-zinc-700 disabled:opacity-50 dark:bg-zinc-100 dark:text-zinc-900 dark:hover:bg-zinc-300"
    >
      {pending ? '保存中…' : '保存计划'}
    </button>
  );
}

const inputClass =
  'w-full rounded-lg border border-zinc-200 bg-transparent px-2 py-1.5 text-sm outline-none focus:border-zinc-400 dark:border-zinc-800';

export function StatsTargetsForm({
  manualDaily,
  aiDaily,
}: {
  manualDaily: number;
  aiDaily: number;
}) {
  const [state, action] = useActionState<TargetsState, FormData>(saveTargets, null);

  return (
    <form action={action} className="mt-3 flex flex-col gap-2 border-t border-zinc-200 pt-3 dark:border-zinc-800">
      <label className="flex items-center justify-between gap-2 text-[11px] text-zinc-500 dark:text-zinc-400">
        人工目标
        <input
          name="manualDaily"
          type="number"
          min={0}
          max={50000}
          defaultValue={manualDaily}
          className={`${inputClass} w-24 text-right`}
        />
      </label>
      <label className="flex items-center justify-between gap-2 text-[11px] text-zinc-500 dark:text-zinc-400">
        AI 目标
        <input
          name="aiDaily"
          type="number"
          min={0}
          max={50000}
          defaultValue={aiDaily}
          className={`${inputClass} w-24 text-right`}
        />
      </label>
      {state?.error && (
        <p className="text-[11px] text-red-600 dark:text-red-400">{state.error}</p>
      )}
      {state?.ok && (
        <p className="text-[11px] text-emerald-600 dark:text-emerald-400">计划已保存</p>
      )}
      <SubmitButton />
    </form>
  );
}
