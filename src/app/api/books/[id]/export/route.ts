import { getBookMeta } from '@/server/books';
import { buildBookExport, exportFilename, type ExportKind } from '@/server/export';

function normalizeKind(value: string | null): ExportKind | null {
  if (value === 'original' || value === 'compressed') return value;
  return null;
}

export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const url = new URL(request.url);
  const kind = normalizeKind(url.searchParams.get('type'));

  if (!kind) {
    return new Response('type 必须是 original 或 compressed', { status: 400 });
  }

  const book = await getBookMeta(id);
  if (!book) return new Response('书籍不存在', { status: 404 });

  const result = buildBookExport(book, kind);
  const filename = exportFilename(book, kind);

  return new Response(result.text, {
    headers: {
      'Content-Type': 'text/plain; charset=utf-8',
      'Content-Disposition': `attachment; filename="book.txt"; filename*=UTF-8''${encodeURIComponent(filename)}`,
      'Cache-Control': 'no-store',
    },
  });
}
