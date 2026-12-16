import { revalidatePath } from 'next/cache';
import { connection } from 'next/server';
import { getChapter, saveChapterDraft } from '@/server/books';
import { getCompression } from '@/server/compression';

type Params = { params: Promise<{ id: string; index: string }> };

/** AI 把正文写入章节时走这个独立接口，统计来源固定为 ai。 */
export async function POST(request: Request, { params }: Params) {
  await connection();
  const { id, index } = await params;
  const idx = Number(index);

  if (!Number.isInteger(idx)) {
    return Response.json({ error: '章节位置无效' }, { status: 400 });
  }

  let body: {
    field?: unknown;
    content?: unknown;
    baseRevision?: unknown;
    note?: unknown;
  };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return Response.json({ error: '请求格式无效' }, { status: 400 });
  }

  const field: 'body' | 'body_compressed' =
    body.field === 'body_compressed' ? 'body_compressed' : 'body';
  const content = String(body.content ?? '');
  const baseRevision = Number(body.baseRevision ?? 0);
  const note = String(body.note ?? '').slice(0, 100) || 'AI 写入正文';

  if (content.length > 200_000) {
    return Response.json({ error: '内容超过 20 万字符' }, { status: 400 });
  }

  const chapter = await getChapter(id, idx);
  if (!chapter) return Response.json({ error: '章节不存在' }, { status: 404 });

  const existingCompressed =
    field === 'body_compressed' ? await getCompression(id, idx) : null;
  const previousChars =
    field === 'body'
      ? chapter.body.replace(/\s/g, '').length
      : (existingCompressed?.content ?? '').replace(/\s/g, '').length;
  const added = content.replace(/\s/g, '').length - previousChars;

  const sourceEvents = added > 0
    ? [{ field, source: 'ai' as const, chars: added, note }]
    : [];

  const result = await saveChapterDraft({
    bookId: id,
    idx,
    title: chapter.title,
    body: field === 'body' ? content : chapter.body,
    bodyCompressed: field === 'body_compressed' ? content : (existingCompressed?.content ?? null),
    baseRevision,
    sourceEvents,
  });

  if (!result.ok) {
    return Response.json(result, { status: result.conflict ? 409 : 400 });
  }

  revalidatePath('/');
  revalidatePath('/stats');
  revalidatePath(`/books/${id}`);
  revalidatePath(`/books/${id}/chapters/${idx}`);

  return Response.json(result);
}
