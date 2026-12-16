import { revalidatePath } from 'next/cache';
import { NextResponse } from 'next/server';
import { connection } from 'next/server';
import { saveChapterDraft } from '@/server/books';

type Params = { params: Promise<{ id: string; index: string }> };

export async function POST(request: Request, { params }: Params) {
  await connection();
  const { id, index } = await params;
  const idx = Number(index);

  if (!Number.isInteger(idx)) {
    return NextResponse.json({ error: '章节位置无效' }, { status: 400 });
  }

  let payload: {
    title?: unknown;
    body?: unknown;
    bodyCompressed?: unknown;
    baseRevision?: unknown;
    sourceEvents?: unknown;
  };
  try {
    payload = (await request.json()) as typeof payload;
  } catch {
    return NextResponse.json({ error: '请求格式无效' }, { status: 400 });
  }

  const title = String(payload.title ?? '');
  const body = String(payload.body ?? '');
  const bodyCompressed = payload.bodyCompressed === null || payload.bodyCompressed === undefined
    ? null
    : String(payload.bodyCompressed);
  const baseRevision = Number(payload.baseRevision ?? 0);
  const sourceEvents = Array.isArray(payload.sourceEvents)
    ? payload.sourceEvents
        .filter((event): event is Record<string, unknown> => {
          if (!event || typeof event !== 'object') return false;
          const field = String(event.field ?? '');
          const source = String(event.source ?? '');
          const chars = Number(event.chars ?? 0);
          return (
            (field === 'body' || field === 'body_compressed') &&
            (source === 'manual' || source === 'ai') &&
            Number.isInteger(chars) &&
            chars > 0 &&
            chars <= 200_000
          );
        })
        .slice(0, 500)
        .map((event) => ({
          field: String(event.field) as 'body' | 'body_compressed',
          source: String(event.source) as 'manual' | 'ai',
          chars: Number(event.chars),
          note: String(event.note ?? '').slice(0, 100),
        }))
    : [];

  if (title.length > 120) {
    return NextResponse.json({ error: '章名超过 120 字' }, { status: 400 });
  }
  if (body.length > 200_000) {
    return NextResponse.json({ error: '正文超过 20 万字符' }, { status: 400 });
  }
  if (!Number.isInteger(baseRevision) || baseRevision < 0) {
    return NextResponse.json({ error: '草稿版本无效' }, { status: 400 });
  }

  try {
    const result = await saveChapterDraft({
      bookId: id,
      idx,
      title,
      body,
      bodyCompressed,
      baseRevision,
      sourceEvents,
    });

    revalidatePath(`/books/${id}`);
    revalidatePath(`/books/${id}/chapters/${idx}`);
    revalidatePath('/');

    return NextResponse.json(result, { status: result.ok ? 200 : 409 });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : '保存失败' },
      { status: 500 },
    );
  }
}
