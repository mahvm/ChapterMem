'use server';

import { revalidatePath } from 'next/cache';
import { deleteCompression, saveCompression } from './compression.ts';
import { runCompression, type CompressionState } from './compression-run.ts';
import { getChapter } from './books.ts';
import { resolveChapterCompressErrors } from './job-errors.ts';
import { formatCompressionText } from './compression-format.ts';

export type { CompressionState };

export type ManualCompressionState = {
  error?: string;
  ok?: boolean;
  content?: string;
  chars?: number;
  ratio?: number;
} | null;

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

/** 用户手工填写 / 修正浓缩正文 */
export async function saveManualCompression(
  _prev: ManualCompressionState,
  formData: FormData,
): Promise<ManualCompressionState> {
  const bookId = String(formData.get('bookId') ?? '').trim();
  const idx = Number(formData.get('idx'));
  const raw = String(formData.get('content') ?? '');
  const content = formatCompressionText(raw);

  if (!bookId || !Number.isInteger(idx)) return { error: '缺少章节标识' };
  if (!content) return { error: '浓缩正文不能为空' };

  const chapter = await getChapter(bookId, idx);
  if (!chapter) return { error: '章节不存在' };

  const ratio = await saveCompression({
    bookId,
    idx,
    content,
    originalChars: chapter.chars || chapter.body.length,
    ratioMax: chapter.ratioMax,
    ratioMin: chapter.ratioMin,
    model: '手工填写',
    thinking: false,
  });

  // 手工填入有效浓缩后，该章原有压缩错误视为已解决
  resolveChapterCompressErrors(bookId, idx);

  revalidatePath(`/books/${bookId}`);
  revalidatePath(`/books/${bookId}/chapters/${idx}`);

  return {
    ok: true,
    content,
    chars: content.replace(/\s/g, '').length,
    ratio,
  };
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
