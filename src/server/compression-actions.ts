'use server';

import { revalidatePath } from 'next/cache';
import { deleteCompression } from './compression.ts';
import { runCompression, type CompressionState } from './compression-run.ts';

export type { CompressionState };

/** 压缩一章 */
export async function compressChapter(
  _prev: CompressionState,
  formData: FormData,
): Promise<CompressionState> {
  const bookId = String(formData.get('bookId') ?? '').trim();
  const idx = Number(formData.get('idx'));

  if (!bookId || !Number.isInteger(idx)) return { error: '缺少章节标识' };

  const result = await runCompression(bookId, idx);

  if (result?.ok) {
    revalidatePath(`/books/${bookId}`);
    revalidatePath(`/books/${bookId}/chapters/${idx}`);
  }

  return result;
}

/** 删除本章的浓缩 */
export async function removeCompression(formData: FormData): Promise<void> {
  const bookId = String(formData.get('bookId') ?? '').trim();
  const idx = Number(formData.get('idx'));
  if (!bookId || !Number.isInteger(idx)) return;

  await deleteCompression(bookId, idx);
  revalidatePath(`/books/${bookId}`);
  revalidatePath(`/books/${bookId}/chapters/${idx}`);
}
