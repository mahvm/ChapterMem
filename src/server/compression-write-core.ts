import type { DatabaseSync } from 'node:sqlite';
import { nowIso } from './db.ts';
import { formatCompressionText } from './compression-format.ts';
import { insertWritingEvent } from './writing-stats-core.ts';
import type { SaveCompressionCommandInput } from './db-write-commands.ts';

export function saveCompressionCore(
  db: DatabaseSync,
  input: SaveCompressionCommandInput,
): number {
  const content = formatCompressionText(input.content);
  const compressedChars = content.replace(/\s/g, '').length;
  const ratio =
    input.originalChars > 0
      ? Math.min(1, Math.max(0.01, compressedChars / input.originalChars))
      : 0.4;

  const previous = db
    .prepare('SELECT body_compressed FROM chapters WHERE book_id = ? AND idx = ?')
    .get(input.bookId, input.idx) as { body_compressed: string | null } | undefined;

  db.exec('BEGIN IMMEDIATE');
  try {
    db.prepare(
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
    ).run(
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

    const previousChars = previous?.body_compressed
      ? String(previous.body_compressed).replace(/\s/g, '').length
      : 0;

    insertWritingEvent(db, {
      bookId: input.bookId,
      idx: input.idx,
      source: 'ai',
      chars: Math.max(0, compressedChars - previousChars),
      note: input.agentName ? `AI 浓缩 · ${input.agentName}` : 'AI 浓缩',
    });

    db.prepare('UPDATE books SET updated_at = ? WHERE id = ?').run(nowIso(), input.bookId);
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }

  return ratio;
}
