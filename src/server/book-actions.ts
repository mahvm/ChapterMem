'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import {
  createWork,
  deleteBook,
  getBookMeta,
  recomputeWarnings,
  updateBookMeta,
} from './books.ts';

export type EditBookState = { error?: string; ok?: boolean } | null;
export type CreateWorkState = { error?: string } | null;

/** 新建一部作品：创建书、默认第一卷和第一章，然后进入写作页。 */
export async function createWorkAction(
  _prev: CreateWorkState,
  formData: FormData,
): Promise<CreateWorkState> {
  const name = String(formData.get('name') ?? '').trim();
  const author = String(formData.get('author') ?? '').trim();
  const intro = String(formData.get('intro') ?? '').trim();

  if (!name) return { error: '书名不能为空' };
  if (name.length > 100) return { error: '书名超过 100 字' };
  if (author.length > 50) return { error: '作者名超过 50 字' };
  if (intro.length > 500) return { error: '简介不能超过 500 字' };

  const id = await createWork({ name, author, intro });

  revalidatePath('/');
  revalidatePath('/books');
  revalidatePath('/shelf');
  redirect(`/books/${id}/chapters/1`);
}

/** 删除整本书（含全部章节） */
export async function removeBook(formData: FormData): Promise<void> {
  const id = String(formData.get('id') ?? '').trim();
  if (!id) return;

  await deleteBook(id);

  revalidatePath('/');
  redirect('/');
}

export type RefreshState = { count: number } | { error: string } | null;

/** 手动重新计算解析告警，返回最新条数供前端提示 */
export async function refreshWarnings(
  _prev: RefreshState,
  formData: FormData,
): Promise<RefreshState> {
  const id = String(formData.get('id') ?? '').trim();
  if (!id) return { error: '缺少书籍 ID' };

  const count = await recomputeWarnings(id);

  revalidatePath('/');
  revalidatePath(`/books/${id}`);
  revalidatePath(`/books/${id}/info`);

  return { count };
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

  // 压缩率按百分数填写（40 表示 40%），落库时换算成 0–1
  const maxPct = Number(String(formData.get('ratioMax') ?? book.ratioMax * 100).trim());
  const minPct = Number(String(formData.get('ratioMin') ?? book.ratioMin * 100).trim());

  if (!Number.isFinite(maxPct) || !Number.isFinite(minPct)) {
    return { error: '压缩率上限与下限必须是数字' };
  }
  if (maxPct <= 0 || maxPct > 100) return { error: '压缩率上限需在 1–100% 之间' };
  if (minPct < 0 || minPct >= 100) return { error: '压缩率下限需在 0–99% 之间' };
  if (maxPct <= minPct) return { error: '压缩率上限必须大于下限' };

  await updateBookMeta(id, {
    name,
    author: authorRaw || null,
    volumes,
    ratioMax: maxPct / 100,
    ratioMin: minPct / 100,
  });

  revalidatePath('/');
  revalidatePath(`/books/${id}`);
  revalidatePath(`/books/${id}/info`);

  return { ok: true };
}
