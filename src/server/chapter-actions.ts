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
  updateChapterTitle,
} from './books.ts';
import type { ChapterKind } from './parse/novel.ts';

const KINDS: ChapterKind[] = ['chapter', '番外', '序章', '楔子', '尾声'];

export type ChapterEditState = { error?: string; ok?: boolean } | null;

export type ChapterBodySaveState = {
  error?: string;
  ok?: boolean;
  chars?: number;
  savedAt?: string;
} | null;

export type ChapterTitleSaveState = {
  error?: string;
  ok?: boolean;
  savedAt?: string;
} | null;

/** 只保存章节标题，供写作界面自动保存使用。 */
export async function saveChapterTitle(
  _prev: ChapterTitleSaveState,
  formData: FormData,
): Promise<ChapterTitleSaveState> {
  const bookId = String(formData.get('bookId') ?? '').trim();
  const idx = Number(formData.get('idx'));
  const title = String(formData.get('title') ?? '').trim();

  if (!bookId || !Number.isInteger(idx)) return { error: '缺少章节标识' };
  if (title.length > 120) return { error: '章名超过 120 字' };

  const existing = await getChapter(bookId, idx);
  if (!existing) return { error: '章节不存在' };

  await updateChapterTitle(bookId, idx, title);
  await recomputeWarnings(bookId);

  return { ok: true, savedAt: new Date().toISOString() };
}

/** 只保存章节正文，供写作界面自动保存使用。 */
export async function saveChapterBody(
  _prev: ChapterBodySaveState,
  formData: FormData,
): Promise<ChapterBodySaveState> {
  const bookId = String(formData.get('bookId') ?? '').trim();
  const idx = Number(formData.get('idx'));
  const body = String(formData.get('body') ?? '');

  if (!bookId || !Number.isInteger(idx)) return { error: '缺少章节标识' };
  if (body.length > 200_000) return { error: '正文超过 20 万字符' };

  const existing = await getChapter(bookId, idx);
  if (!existing) return { error: '章节不存在' };

  await updateChapter(bookId, idx, {
    kind: existing.kind,
    number: existing.number,
    title: existing.title,
    body,
  });
  await recomputeWarnings(bookId);

  return {
    ok: true,
    chars: body.replace(/\s/g, '').length,
    savedAt: new Date().toISOString(),
  };
}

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
  const numberRaw = String(formData.get('number') ?? '').trim();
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

  let number: number | null = null;
  if (numberRaw !== '') {
    const parsed = Number(numberRaw);
    if (!Number.isInteger(parsed) || parsed < 0) {
      return { error: '编号必须是非负整数，留空表示无编号' };
    }
    number = parsed;
  }

  const idx = await createChapter(bookId, target, {
    kind: kindRaw as ChapterKind,
    number,
    title,
    body,
  });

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
