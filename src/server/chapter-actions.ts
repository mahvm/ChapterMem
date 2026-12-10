'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import {
  createChapter,
  deleteChapter,
  getChapter,
  moveChapter,
  recomputeWarnings,
  updateChapter,
} from './books.ts';
import type { ChapterKind } from './parse/novel.ts';

const KINDS: ChapterKind[] = ['chapter', '番外', '序章', '楔子', '尾声'];

export type ChapterEditState = { error?: string; ok?: boolean } | null;

/** 章节改动后：重算告警 + 刷新相关页面 */
async function afterChapterChange(bookId: string): Promise<void> {
  await recomputeWarnings(bookId);
  revalidatePath('/');
  revalidatePath(`/books/${bookId}`);
  revalidatePath(`/books/${bookId}/info`);
}

export async function saveChapter(
  _prev: ChapterEditState,
  formData: FormData,
): Promise<ChapterEditState> {
  const bookId = String(formData.get('bookId') ?? '').trim();
  const idx = Number(formData.get('idx'));
  const title = String(formData.get('title') ?? '').trim();
  const numberRaw = String(formData.get('number') ?? '').trim();
  const kindRaw = String(formData.get('kind') ?? '').trim();
  const body = String(formData.get('body') ?? '');

  if (!bookId || !Number.isInteger(idx)) return { error: '缺少章节标识' };
  if (title.length > 120) return { error: '章名超过 120 字' };
  if (!KINDS.includes(kindRaw as ChapterKind)) return { error: '章节类型不合法' };
  if (body.length > 200_000) return { error: '正文超过 20 万字符' };

  let number: number | null = null;
  if (numberRaw !== '') {
    const parsed = Number(numberRaw);
    if (!Number.isInteger(parsed) || parsed < 0) {
      return { error: '编号必须是非负整数，留空表示无编号' };
    }
    number = parsed;
  }

  const existing = await getChapter(bookId, idx);
  if (!existing) return { error: '章节不存在' };

  await updateChapter(bookId, idx, {
    kind: kindRaw as ChapterKind,
    number,
    title,
    body,
  });

  await afterChapterChange(bookId);
  revalidatePath(`/books/${bookId}/chapters/${idx}`);

  return { ok: true };
}

/** 新建一章（可指定位置），并跳到它的编辑页 */
export async function addChapter(formData: FormData): Promise<void> {
  const bookId = String(formData.get('bookId') ?? '').trim();
  if (!bookId) return;

  const idxRaw = String(formData.get('idx') ?? '').trim();
  let target: number | null = null;

  if (idxRaw !== '') {
    const parsed = Number(idxRaw);
    // 位置必须是正整数；非法输入回退到末尾插入
    if (Number.isInteger(parsed) && parsed > 0) target = parsed;
  }

  const idx = await createChapter(bookId, target);

  await afterChapterChange(bookId);
  redirect(`/books/${bookId}/chapters/${idx}/edit`);
}

export async function removeChapter(formData: FormData): Promise<void> {
  const bookId = String(formData.get('bookId') ?? '').trim();
  const idx = Number(formData.get('idx'));

  if (!bookId || !Number.isInteger(idx)) return;

  await deleteChapter(bookId, idx);

  await afterChapterChange(bookId);
  redirect(`/books/${bookId}`);
}

export async function shiftChapter(formData: FormData): Promise<void> {
  const bookId = String(formData.get('bookId') ?? '').trim();
  const idx = Number(formData.get('idx'));
  const dir = Number(formData.get('dir')) === -1 ? -1 : 1;

  if (!bookId || !Number.isInteger(idx)) return;

  const nextIdx = await moveChapter(bookId, idx, dir);

  await afterChapterChange(bookId);
  redirect(`/books/${bookId}/chapters/${nextIdx}/edit`);
}
