'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { createChapter, recomputeWarnings } from './books.ts';
import type { ChapterKind } from './parse/novel.ts';

const KINDS: ChapterKind[] = ['chapter', '番外', '序章', '楔子', '尾声'];

/** 章节改动后：重算告警 + 刷新相关页面 */
async function afterChapterChange(bookId: string): Promise<void> {
  await recomputeWarnings(bookId);
  revalidatePath('/');
  revalidatePath(`/books/${bookId}`);
  revalidatePath(`/books/${bookId}/info`);
}

export type ChapterCreateState = { error?: string } | null;

/**
 * 新建一章：填完再落库，避免先插入空章节。
 * 位置与编号都可以手填；位置留空则追加到末尾。
 */
export async function createChapterAction(
  _prev: ChapterCreateState,
  formData: FormData,
): Promise<ChapterCreateState> {
  const bookId = String(formData.get('bookId') ?? '').trim();
  const idxRaw = String(formData.get('idx') ?? '').trim();
  const kindRaw = String(formData.get('kind') ?? '').trim();
  const title = String(formData.get('title') ?? '').trim();
  const body = String(formData.get('body') ?? '');

  if (!bookId) return { error: '缺少书籍标识' };
  if (title.length > 120) return { error: '章名超过 120 字' };
  if (!KINDS.includes(kindRaw as ChapterKind)) return { error: '章节类型不合法' };
  if (body.length > 200_000) return { error: '正文超过 20 万字符' };

  let target: number | null = null;
  if (idxRaw !== '') {
    const parsed = Number(idxRaw);
    if (!Number.isInteger(parsed) || parsed < 1) {
      return { error: '位置必须是正整数，留空表示追加到末尾' };
    }
    target = parsed;
  }

  const idx = await createChapter(bookId, target, {
    kind: kindRaw as ChapterKind,
    title,
    body,
  });

  await afterChapterChange(bookId);
  redirect(`/books/${bookId}/chapters/${idx}`);
}
