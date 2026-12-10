'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { deleteBook, getBookMeta, recomputeWarnings, updateBookMeta } from './books.ts';

export type EditBookState = { error?: string; ok?: boolean } | null;

/** 删除整本书（含全部章节） */
export async function removeBook(formData: FormData): Promise<void> {
  const id = String(formData.get('id') ?? '').trim();
  if (!id) return;

  await deleteBook(id);

  revalidatePath('/');
  redirect('/');
}

/** 手动重新计算解析告警 */
export async function refreshWarnings(formData: FormData): Promise<void> {
  const id = String(formData.get('id') ?? '').trim();
  if (!id) return;

  await recomputeWarnings(id);

  revalidatePath('/');
  revalidatePath(`/books/${id}`);
  revalidatePath(`/books/${id}/info`);
}

export async function saveBookMeta(
  _prev: EditBookState,
  formData: FormData,
): Promise<EditBookState> {
  const id = String(formData.get('id') ?? '').trim();
  const name = String(formData.get('name') ?? '').trim();
  const authorRaw = String(formData.get('author') ?? '').trim();
  const volumesRaw = String(formData.get('volumes') ?? '');

  if (!id) return { error: '缺少书籍 ID' };
  if (!name) return { error: '书名不能为空' };
  if (name.length > 100) return { error: '书名超过 100 字' };
  if (authorRaw.length > 50) return { error: '作者名超过 50 字' };

  const book = await getBookMeta(id);
  if (!book) return { error: '书籍不存在' };

  const volumes = volumesRaw
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line !== '');

  if (volumes.length > 100) return { error: '卷数过多（上限 100）' };
  if (volumes.some((v) => v.length > 60)) return { error: '单个卷名超过 60 字' };

  await updateBookMeta(id, {
    name,
    author: authorRaw || null,
    volumes,
  });

  revalidatePath('/');
  revalidatePath(`/books/${id}`);
  revalidatePath(`/books/${id}/info`);

  return { ok: true };
}
