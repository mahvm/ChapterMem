'use server';

import { revalidatePath } from 'next/cache';
import { runCompression, type CompressionState } from './compression-run.ts';

export type { CompressionState };

/** 压缩一章 */
export async function compressChapter(
  _prev: CompressionState,
  formData: FormData,
): Promise<CompressionState> {
  const bookId = String(formData.get('bookId') ?? '').trim();
  const idx = Number(formData.get('idx'));
  const agentId = String(formData.get('agentId') ?? '').trim();

  if (!bookId || !Number.isInteger(idx)) return { error: '缺少章节标识' };
  if (!agentId) return { error: '请选择压缩智能体' };

  const result = await runCompression(bookId, idx, { agentId });

  if (result?.ok) {
    revalidatePath(`/books/${bookId}`);
    revalidatePath(`/books/${bookId}/chapters/${idx}`);
  }

  return result;
}

