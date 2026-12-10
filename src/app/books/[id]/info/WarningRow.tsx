'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';

export function WarningRow({
  bookId,
  order,
  line,
  kindLabel,
  actual,
  expected,
  text,
}: {
  bookId: string;
  order: number;
  line: number;
  kindLabel: string;
  actual: number;
  expected: number | null;
  text: string;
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
    </tr>
  );
}
