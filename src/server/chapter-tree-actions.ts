'use server';

import { revalidatePath } from 'next/cache';
import {
  addVolume,
  createChapter,
  deleteChapter,
  deleteVolume,
  getBookMeta,
  reorderChapterTree,
  setChapterWorkflowStatus,
  updateBookMeta,
  type ChapterTreeOrderItem,
  type ChapterWorkflowStatus,
} from './books.ts';
import { parseNovelText } from './parse/novel.ts';

const STATUSES: ChapterWorkflowStatus[] = ['draft', 'writing', 'review', 'done'];

function revalidateBook(bookId: string): void {
  revalidatePath('/');
  revalidatePath(`/books/${bookId}`);
  revalidatePath(`/books/${bookId}/info`);
  revalidatePath(`/books/${bookId}/compress`);
}

export async function quickCreateChapter(input: {
  bookId: string;
  afterIdx?: number;
  volumeIdx?: number | null;
}): Promise<{ ok: boolean; idx?: number; error?: string }> {
  const bookId = String(input.bookId ?? '').trim();
  if (!bookId) return { ok: false, error: '缺少书籍标识' };

  const afterIdx = Number(input.afterIdx ?? 0);
  const target = Number.isInteger(afterIdx) && afterIdx > 0 ? afterIdx + 1 : null;

  try {
    const idx = await createChapter(bookId, target, {
      kind: 'chapter',
      title: '',
      volumeIdx: input.volumeIdx ?? null,
    });
    revalidateBook(bookId);
    return { ok: true, idx };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : '新建章节失败' };
  }
}

export async function quickDeleteChapter(input: {
  bookId: string;
  idx: number;
}): Promise<{ ok: boolean; error?: string }> {
  const bookId = String(input.bookId ?? '').trim();
  const idx = Number(input.idx);
  if (!bookId || !Number.isInteger(idx)) return { ok: false, error: '缺少章节标识' };

  await deleteChapter(bookId, idx);
  revalidateBook(bookId);
  return { ok: true };
}

export async function createVolumeAction(input: {
  bookId: string;
  name?: string;
}): Promise<{ ok: boolean; volumeIdx?: number; error?: string }> {
  const bookId = String(input.bookId ?? '').trim();
  if (!bookId) return { ok: false, error: '缺少书籍标识' };

  try {
    const volumeIdx = await addVolume(bookId, String(input.name ?? ''));
    revalidateBook(bookId);
    return { ok: true, volumeIdx };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : '新建卷失败' };
  }
}

export async function deleteVolumeAction(input: {
  bookId: string;
  volumeIdx: number;
}): Promise<{ ok: boolean; error?: string }> {
  const bookId = String(input.bookId ?? '').trim();
  const volumeIdx = Number(input.volumeIdx);
  if (!bookId || !Number.isInteger(volumeIdx) || volumeIdx < 1) {
    return { ok: false, error: '缺少卷标识' };
  }

  await deleteVolume(bookId, volumeIdx);
  revalidateBook(bookId);
  return { ok: true };
}

export async function setWorkflowStatusAction(input: {
  bookId: string;
  idx: number;
  status: string;
}): Promise<{ ok: boolean; error?: string }> {
  const bookId = String(input.bookId ?? '').trim();
  const idx = Number(input.idx);
  const status = String(input.status ?? '') as ChapterWorkflowStatus;

  if (!bookId || !Number.isInteger(idx)) return { ok: false, error: '缺少章节标识' };
  if (!STATUSES.includes(status)) return { ok: false, error: '状态无效' };

  await setChapterWorkflowStatus(bookId, idx, status);
  revalidateBook(bookId);
  return { ok: true };
}

export async function reorderChapterTreeAction(input: {
  bookId: string;
  chapters: ChapterTreeOrderItem[];
  volumes: string[];
}): Promise<{
  ok: boolean;
  mapping?: Record<number, number>;
  error?: string;
}> {
  const bookId = String(input.bookId ?? '').trim();
  if (!bookId) return { ok: false, error: '缺少书籍标识' };

  try {
    const mapping = await reorderChapterTree(bookId, input.chapters, input.volumes);
    revalidateBook(bookId);
    return { ok: true, mapping };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : '排序失败' };
  }
}

export async function importChaptersAction(formData: FormData): Promise<{
  ok: boolean;
  count?: number;
  error?: string;
}> {
  const bookId = String(formData.get('bookId') ?? '').trim();
  const file = formData.get('file');
  if (!bookId) return { ok: false, error: '缺少书籍标识' };
  if (!(file instanceof File)) return { ok: false, error: '没有选择文件' };
  if (file.size > 20 * 1024 * 1024) return { ok: false, error: '文件超过 20MB' };

  const book = await getBookMeta(bookId);
  if (!book) return { ok: false, error: '书籍不存在' };

  const text = await file.text();
  const parsed = parseNovelText(text, file.name || 'import.txt');
  if (parsed.chapters.length === 0) return { ok: false, error: '没有解析到章节' };

  const volumeOffset = book.volumes.length;
  const volumes = [...book.volumes, ...parsed.novel.volumes];

  try {
    for (const chapter of parsed.chapters) {
      await createChapter(bookId, null, {
        kind: chapter.kind,
        title: chapter.title,
        body: chapter.body,
        volumeIdx: chapter.volumeIdx === null ? null : volumeOffset + chapter.volumeIdx,
      });
    }
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : '导入失败' };
  }

  await updateBookMeta(bookId, {
    name: book.name,
    author: book.author,
    volumes,
    ratioMax: book.ratioMax,
    ratioMin: book.ratioMin,
  });

  revalidateBook(bookId);
  return { ok: true, count: parsed.chapters.length };
}
