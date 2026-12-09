'use client';

import { useActionState } from 'react';
import { useFormStatus } from 'react-dom';
import { uploadNovel, type UploadState } from '@/server/upload-action';

function SubmitButton() {
  const { pending } = useFormStatus();
  return (
    <button
      type="submit"
      disabled={pending}
      className="rounded-md bg-zinc-900 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-zinc-700 disabled:opacity-50 dark:bg-zinc-100 dark:text-zinc-900 dark:hover:bg-zinc-300"
    >
      {pending ? '解析中…' : '上传并解析'}
    </button>
  );
}

export function UploadForm() {
  const [state, action] = useActionState<UploadState, FormData>(uploadNovel, null);

  return (
    <form action={action} className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-3">
        <input
          type="file"
          name="file"
          accept=".txt,text/plain"
          required
          className="block w-full max-w-sm cursor-pointer rounded-md border border-zinc-200 bg-white px-3 py-2 text-sm text-zinc-600 file:mr-3 file:rounded file:border-0 file:bg-zinc-100 file:px-3 file:py-1 file:text-sm file:text-zinc-700 hover:file:bg-zinc-200 dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-300 dark:file:bg-zinc-800 dark:file:text-zinc-200"
        />
        <SubmitButton />
      </div>
      {state?.error && (
        <p className="text-sm text-red-600 dark:text-red-400">{state.error}</p>
      )}
      <p className="text-xs leading-6 text-zinc-400 dark:text-zinc-500">
        支持 UTF-8 / GBK 编码的 TXT，单文件上限 30 MB。章节标题需独占一行，形如
        「第12章 标题」或「第十二章 标题」。
      </p>
    </form>
  );
}
