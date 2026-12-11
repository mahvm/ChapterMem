'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { removeJobError } from '@/server/job-error-actions';

export function WarningRow({
  bookId,
  errorId,
  order,
  line,
  kindLabel,
  actual,
  expected,
  text,
  status,
  occurrences,
}: {
  bookId: string;
  errorId: number;
  order: number;
  line: number;
  kindLabel: string;
  actual: number;
  expected: number | null;
  text: string;
  status: 'open' | 'resolved';
  occurrences: number;
}) {
  const router = useRouter();
  const href = `/books/${bookId}/chapters/${line}/edit`;
  const go = () => router.push(href);

  return (
    <tr
      onClick={go}
      onKeyDown={(event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          go();
        }
      }}
      tabIndex={0}
      role="link"
      aria-label={`前往第${line}章的编辑页`}
      className="cursor-pointer transition-colors hover:bg-zinc-50 focus:bg-zinc-50 focus:outline-none dark:hover:bg-zinc-900 dark:focus:bg-zinc-900"
    >
      <td className="px-3 py-2 tabular-nums text-zinc-400">{order}</td>
      <td className="px-3 py-2 tabular-nums">
        <Link
          href={href}
          onClick={(event) => event.stopPropagation()}
          className="text-zinc-500 underline-offset-4 hover:text-zinc-900 hover:underline dark:text-zinc-400 dark:hover:text-zinc-100"
        >
          {line}
        </Link>
      </td>
      <td className="whitespace-nowrap px-3 py-2 text-amber-600 dark:text-amber-500">
        {kindLabel}
      </td>
      <td className="px-3 py-2 tabular-nums text-zinc-700 dark:text-zinc-300">{actual}</td>
      <td className="px-3 py-2 tabular-nums text-zinc-500">{expected ?? '—'}</td>
      <td className="px-3 py-2 text-zinc-600 dark:text-zinc-400">{text}</td>
      <td className="whitespace-nowrap px-3 py-2 text-xs">
        {status === 'open' ? (
          <span className="text-amber-600 dark:text-amber-500">未解决</span>
        ) : (
          <span className="text-emerald-600 dark:text-emerald-500">已解决</span>
        )}
        {occurrences > 1 && (
          <span className="ml-1.5 text-zinc-400 dark:text-zinc-500">×{occurrences}</span>
        )}
      </td>
      <td className="px-3 py-2">
        <form action={removeJobError} onClick={(event) => event.stopPropagation()}>
          <input type="hidden" name="id" value={errorId} />
          <button
            type="submit"
            className="rounded border border-zinc-200 px-2 py-0.5 text-xs text-zinc-500 transition-colors hover:border-red-200 hover:text-red-600 dark:border-zinc-800 dark:text-zinc-400 dark:hover:border-red-900 dark:hover:text-red-400"
          >
            删除
          </button>
        </form>
      </td>
    </tr>
  );
}
