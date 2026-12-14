import { getBookMeta } from '@/server/books';
import { addPinnedMaterial, deletePinnedMaterial, getDiscussion } from '@/server/discussions';
import { decodeTextFile } from '@/server/chat-files';

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  if (!(await getDiscussion(id))) {
    return Response.json({ error: '讨论不存在' }, { status: 404 });
  }

  try {
    const formData = await request.formData();
    const source = String(formData.get('source') ?? 'upload');
    const agentIds = formData
      .getAll('agentIds')
      .map((item) => String(item).trim())
      .filter(Boolean);

    if (agentIds.length === 0) {
      return Response.json({ error: '请至少指定一个智能体' }, { status: 400 });
    }

    if (source === 'book') {
      const bookId = String(formData.get('bookId') ?? '').trim();
      if (!bookId) return Response.json({ error: '缺少书籍编号' }, { status: 400 });

      const book = await getBookMeta(bookId);
      if (!book) return Response.json({ error: '书籍不存在' }, { status: 404 });

      const { buildBookExport } = await import('@/server/export');
      const exported = buildBookExport(book, 'original');
      if (!exported.text.trim()) {
        return Response.json({ error: '书籍正文为空' }, { status: 400 });
      }

      const saved = await addPinnedMaterial({
        sessionId: id,
        name: book.name,
        content: exported.text,
        sourceType: 'book',
        sourceBookId: book.id,
        agentIds,
      });
      return Response.json(saved);
    }

    const file = formData.get('file');
    if (!(file instanceof File)) {
      return Response.json({ error: '没有收到文件' }, { status: 400 });
    }
    if (file.size > 30 * 1024 * 1024) {
      return Response.json({ error: '文件超过 30 MB 上限' }, { status: 400 });
    }

    const content = decodeTextFile(await file.arrayBuffer());
    if (!content.trim()) {
      return Response.json({ error: '文件内容为空' }, { status: 400 });
    }

    const saved = await addPinnedMaterial({
      sessionId: id,
      name: file.name || '未命名资料.txt',
      content,
      sourceType: 'upload',
      agentIds,
    });
    return Response.json(saved);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return Response.json({ error: message }, { status: 500 });
  }
}

export async function DELETE(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const url = new URL(request.url);
  const materialId = url.searchParams.get('materialId') ?? '';
  if (!materialId) {
    return Response.json({ error: '缺少资料编号' }, { status: 400 });
  }

  await deletePinnedMaterial(id, materialId);
  return Response.json({ ok: true });
}
