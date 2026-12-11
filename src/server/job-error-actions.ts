'use server';

import { revalidatePath } from 'next/cache';
import { deleteJobErrorRecord } from './job-errors.ts';

/** 显式删除一条错误记录（含已解决记录） */
export async function removeJobError(formData: FormData): Promise<void> {
  const id = Number(formData.get('id'));
  if (!Number.isInteger(id) || id <= 0) return;

  const bookId = deleteJobErrorRecord(id);
  if (!bookId) return;

  revalidatePath(`/books/${bookId}`);
  revalidatePath(`/books/${bookId}/info`);
}
