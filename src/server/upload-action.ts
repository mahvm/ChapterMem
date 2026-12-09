'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { saveBook, uniqueSlug } from './books.ts';
import { parseNovelText } from './parse/novel.ts';

export type UploadState = { error: string } | null;

const MAX_BYTES = 30 * 1024 * 1024;

/** 优先按 UTF-8 解码，失败则退回 GBK（中文 TXT 常见编码） */
function decodeText(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    try {
      return new TextDecoder('gbk').decode(bytes);
    } catch {
      return new TextDecoder('utf-8').decode(bytes);
    }
  }
}

export async function uploadNovel(
  _prev: UploadState,
  formData: FormData,
): Promise<UploadState> {
  const file = formData.get('file');

  if (!(file instanceof File) || file.size === 0) {
    return { error: '请先选择一个 TXT 文件' };
  }
  if (file.size > MAX_BYTES) {
    return { error: `文件超过 ${MAX_BYTES / 1024 / 1024} MB，请先拆分` };
  }

  const text = decodeText(await file.arrayBuffer());
  if (!text.trim()) {
    return { error: '文件内容为空' };
  }

  const data = parseNovelText(text, file.name);
  if (data.chapters.length === 0) {
    return { error: '没有识别到章节，请确认文件里有独占一行的「第X章 标题」' };
  }

  const slug = await uniqueSlug(file.name);
  await saveBook(slug, data);

  revalidatePath('/');
  redirect(`/books/${encodeURIComponent(slug)}`);
}
