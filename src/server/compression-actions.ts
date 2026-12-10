'use server';

import { revalidatePath } from 'next/cache';
import { getChapter } from './books.ts';
import { deleteCompression, saveCompression } from './compression.ts';
import { completeChat } from './ai/client.ts';
import { buildCompressionPrompt, compressionLimit } from './ai/prompts.ts';
import { getAiSettings } from './ai/settings.ts';

export type CompressionState = {
  error?: string;
  ok?: boolean;
  content?: string;
  chars?: number;
} | null;

/** 压缩一章 */
export async function compressChapter(
  _prev: CompressionState,
  formData: FormData,
): Promise<CompressionState> {
  const bookId = String(formData.get('bookId') ?? '').trim();
  const idx = Number(formData.get('idx'));

  if (!bookId || !Number.isInteger(idx)) return { error: '缺少章节标识' };

  const chapter = await getChapter(bookId, idx);
  if (!chapter) return { error: '章节不存在' };
  if (!chapter.body.trim()) return { error: '本章没有正文，无法压缩' };

  const settings = await getAiSettings();
  const maxChars = compressionLimit(chapter.chars || chapter.body.length);

  // 便于排查「这次压缩到底有没有思考」
  console.log(
    `[compress] book=${bookId} idx=${idx} model=${settings.model} ` +
      `thinking=${settings.taskThinking ? 'on' : 'off'} maxChars=${maxChars}`,
  );

  const prompt = buildCompressionPrompt({
    id: chapter.number ?? idx,
    title: chapter.title || '',
    text: chapter.body,
    maxChars,
  });

  try {
    const raw = await completeChat({
      settings,
      messages: [{ role: 'user', content: prompt }],
      // 输出约为 maxChars 字，预留足够 token
      maxTokens: Math.min(32768, Math.ceil(maxChars * 2) + 512),
      // 是否思考由设置决定（默认关闭，思考会显著变慢）
      disableThinking: !settings.taskThinking,
    });

    const content = raw.trim();
    if (!content) return { error: '模型返回为空，请重试' };

    await saveCompression({
      bookId,
      idx,
      content,
      originalChars: chapter.chars || chapter.body.length,
    });

    revalidatePath(`/books/${bookId}`);
    revalidatePath(`/books/${bookId}/chapters/${idx}`);

    return { ok: true, content, chars: content.replace(/\s/g, '').length };
  } catch (err) {
    return { error: err instanceof Error ? err.message : String(err) };
  }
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
