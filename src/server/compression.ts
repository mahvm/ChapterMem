import { getDb, nowIso } from './db.ts';

export interface ChapterCompression {
  idx: number;
  content: string;
  /** 压缩后字数 */
  chars: number;
  /** 压缩后 / 原始，0–1 */
  ratio: number;
}

/** 读取某章的浓缩正文（存在 chapters.body_compressed） */
export async function getCompression(
  bookId: string,
  idx: number,
): Promise<ChapterCompression | null> {
  const row = getDb()
    .prepare(
      `SELECT idx, body_compressed, compression_ratio
         FROM chapters
        WHERE book_id = ? AND idx = ? AND body_compressed IS NOT NULL`,
    )
    .get(bookId, idx) as Record<string, unknown> | undefined;

  if (!row) return null;
  const content = String(row.body_compressed);

  return {
    idx: Number(row.idx),
    content,
    chars: Number(row.compression_ratio) > 0
      ? Math.round(content.replace(/\s/g, '').length)
      : content.length,
    ratio: Number(row.compression_ratio),
  };
}

/** 已浓缩的章节序号集合，用于目录打标 */
export async function listCompressedIdx(bookId: string): Promise<Set<number>> {
  const rows = getDb()
    .prepare(
      'SELECT idx FROM chapters WHERE book_id = ? AND body_compressed IS NOT NULL',
    )
    .all(bookId) as { idx: number }[];
  return new Set(rows.map((r) => Number(r.idx)));
}

/** 写入浓缩正文与压缩率（压缩率 = 压缩后字数 / 原始字数） */
export async function saveCompression(input: {
  bookId: string;
  idx: number;
  content: string;
  originalChars: number;
}): Promise<number> {
  const compressedChars = input.content.replace(/\s/g, '').length;
  const ratio =
    input.originalChars > 0
      ? Math.min(1, Math.max(0.01, compressedChars / input.originalChars))
      : 0.4;

  getDb()
    .prepare(
      `UPDATE chapters
          SET body_compressed = ?, compression_ratio = ?
        WHERE book_id = ? AND idx = ?`,
    )
    .run(input.content, ratio, input.bookId, input.idx);

  getDb()
    .prepare('UPDATE books SET updated_at = ? WHERE id = ?')
    .run(nowIso(), input.bookId);

  return ratio;
}

/** 删除浓缩：压缩正文置空、压缩率回到 100%（满足表上的 CHECK 约束） */
export async function deleteCompression(bookId: string, idx: number): Promise<void> {
  getDb()
    .prepare(
      `UPDATE chapters
          SET body_compressed = NULL, compression_ratio = 1.0
        WHERE book_id = ? AND idx = ?`,
    )
    .run(bookId, idx);

  getDb()
    .prepare('UPDATE books SET updated_at = ? WHERE id = ?')
    .run(nowIso(), bookId);
}
