import { getDb, nowIso } from './db.ts';
import { formatCompressionText } from './compression-format.ts';

export interface ChapterCompression {
  idx: number;
  content: string;
  /** 压缩后字数 */
  chars: number;
  /** 压缩后 / 原始，0–1 */
  ratio: number;
  /** 生成时允许的压缩率上限（如 0.4） */
  ratioMax: number;
  /** 生成时允许的压缩率下限（如 0.1） */
  ratioMin: number;
  /** 生成该文本的模型名 */
  model: string | null;
  /** 生成时是否开启了思考模式 */
  thinking: boolean;
  agentId: string | null;
  agentName: string | null;
}

/** 读取某章的浓缩正文（存在 chapters.body_compressed） */
export async function getCompression(
  bookId: string,
  idx: number,
): Promise<ChapterCompression | null> {
  const row = getDb()
    .prepare(
      `SELECT idx, body_compressed, compression_ratio,
              compression_ratio_max, compression_ratio_min,
              compression_model, compression_thinking,
              compression_agent_id, compression_agent_name
         FROM chapters
        WHERE book_id = ? AND idx = ? AND body_compressed IS NOT NULL`,
    )
    .get(bookId, idx) as Record<string, unknown> | undefined;

  if (!row) return null;
  const content = String(row.body_compressed);

  return {
    idx: Number(row.idx),
    content,
    chars: Math.round(content.replace(/\s/g, '').length),
    ratio: Number(row.compression_ratio),
    ratioMax: Number(row.compression_ratio_max ?? 0.4),
    ratioMin: Number(row.compression_ratio_min ?? 0.1),
    model: row.compression_model === null ? null : String(row.compression_model),
    thinking: Number(row.compression_thinking ?? 0) === 1,
    agentId:
      row.compression_agent_id === null || row.compression_agent_id === undefined
        ? null
        : String(row.compression_agent_id),
    agentName:
      row.compression_agent_name === null || row.compression_agent_name === undefined
        ? null
        : String(row.compression_agent_name),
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
  /** 本次使用的压缩率上限，默认 0.4 */
  ratioMax?: number;
  /** 本次使用的压缩率下限，默认 0.1 */
  ratioMin?: number;
  model?: string | null;
  thinking?: boolean;
  agentId?: string | null;
  agentName?: string | null;
}): Promise<number> {
  const content = formatCompressionText(input.content);
  const compressedChars = content.replace(/\s/g, '').length;
  const ratio =
    input.originalChars > 0
      ? Math.min(1, Math.max(0.01, compressedChars / input.originalChars))
      : 0.4;

  getDb()
    .prepare(
      `UPDATE chapters
          SET body_compressed = ?,
              compression_ratio = ?,
              compression_ratio_max = ?,
              compression_ratio_min = ?,
              compression_model = ?,
              compression_thinking = ?,
              compression_agent_id = ?,
              compression_agent_name = ?
        WHERE book_id = ? AND idx = ?`,
    )
    .run(
      content,
      ratio,
      input.ratioMax ?? 0.4,
      input.ratioMin ?? 0.1,
      input.model ?? null,
      input.thinking ? 1 : 0,
      input.agentId ?? null,
      input.agentName ?? null,
      input.bookId,
      input.idx,
    );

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
          SET body_compressed = NULL,
              compression_ratio = 1.0,
              compression_model = NULL,
              compression_thinking = 0
        WHERE book_id = ? AND idx = ?`,
    )
    .run(bookId, idx);

  getDb()
    .prepare('UPDATE books SET updated_at = ? WHERE id = ?')
    .run(nowIso(), bookId);
}
