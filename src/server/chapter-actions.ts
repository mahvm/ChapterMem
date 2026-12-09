'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { deleteChapter, getChapter, moveChapter, updateChapter } from './books.ts';

export type ChapterEditState = { error?: string; ok?: boolean } | null;

function revalidateBook(bookId: string): void {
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
  const label = String(formData.get('label') ?? '').trim();
  const title = String(formData.get('title') ?? '').trim();
  const numberRaw = String(formData.get('number') ?? '').trim();

  if (!bookId || !Number.isInteger(idx)) return { error: '缺少章节标识' };
  if (!label) return { error: '章节标记不能为空（如「第12章」「番外2」）' };
  if (label.length > 40) return { error: '章节标记超过 40 字' };
  if (title.length > 120) return { error: '章名超过 120 字' };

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

  await updateChapter(bookId, idx, { label, number, title });

  revalidateBook(bookId);
  revalidatePath(`/books/${bookId}/chapters/${idx}`);

  return { ok: true };
}

export async function removeChapter(formData: FormData): Promise<void> {
  const bookId = String(formData.get('bookId') ?? '').trim();
  const idx = Number(formData.get('idx'));

  if (!bookId || !Number.isInteger(idx)) return;

  await deleteChapter(bookId, idx);

  revalidateBook(bookId);
  redirect(`/books/${bookId}`);
}

export async function shiftChapter(formData: FormData): Promise<void> {
  const bookId = String(formData.get('bookId') ?? '').trim();
  const idx = Number(formData.get('idx'));
  const dir = Number(formData.get('dir')) === -1 ? -1 : 1;

  if (!bookId || !Number.isInteger(idx)) return;

  const nextIdx = await moveChapter(bookId, idx, dir);

  revalidateBook(bookId);
  redirect(`/books/${bookId}/chapters/${nextIdx}/edit`);
}
