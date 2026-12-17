import type { DatabaseSync } from 'node:sqlite';
import { countDialogueChars } from './text-metrics.ts';
import { nowIso } from './db.ts';
import { insertWritingEvent } from './writing-stats-core.ts';
import type {
  ChapterDraftSaveResult,
  SaveChapterDraftCommandInput,
} from './db-write-commands.ts';

const DEFAULT_RATIO_MAX = 0.4;
const VERSION_SNAPSHOT_MIN_MS = 5 * 60 * 1000;
const VERSION_SNAPSHOT_MIN_CHARS = 200;

function chapterRatioMax(body: string, chars: number, bookRatioMax: number): number {
  const dialogue = countDialogueChars(body);
  const ratio = chars > 0 ? dialogue / chars : 0;
  return Math.min(1, Math.max(bookRatioMax, Number(ratio.toFixed(4))));
}

function insertChapterVersion(
  db: DatabaseSync,
  input: {
    bookId: string;
    idx: number;
    revision: number;
    title: string;
    body: string;
    bodyCompressed: string | null;
    chars: number;
    field: 'body' | 'body_compressed' | 'both';
    source: 'auto' | 'conflict';
  },
): void {
  db.prepare(
    `INSERT INTO chapter_versions
       (book_id, idx, revision, title, body, body_compressed, chars, field, source, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    input.bookId,
    input.idx,
    input.revision,
    input.title,
    input.body,
    input.bodyCompressed,
    input.chars,
    input.field,
    input.source,
    nowIso(),
  );
}

export function saveChapterDraftCore(
  db: DatabaseSync,
  input: SaveChapterDraftCommandInput,
): ChapterDraftSaveResult {
  const chars = input.body.replace(/\s/g, '').length;
  const compressedChars = input.bodyCompressed?.replace(/\s/g, '').length ?? 0;

  const bookRow = db
    .prepare('SELECT compression_ratio_max FROM books WHERE id = ?')
    .get(input.bookId) as { compression_ratio_max?: number } | undefined;
  const bookMax = Number(bookRow?.compression_ratio_max ?? DEFAULT_RATIO_MAX);
  const ratioMax = chapterRatioMax(input.body, chars, bookMax);
  const compressionRatio =
    chars > 0 ? Math.min(1, Math.max(0.01, compressedChars / chars)) : 1;

  return transaction(db, () => {
    const row = db
      .prepare(
        `SELECT title, body, body_compressed, revision, chars
           FROM chapters
          WHERE book_id = ? AND idx = ?`,
      )
      .get(input.bookId, input.idx) as
      | {
          title: string;
          body: string;
          body_compressed: string | null;
          revision: number;
          chars: number;
        }
      | undefined;

    if (!row) throw new Error('章节不存在');

    const current = {
      title: String(row.title),
      body: String(row.body),
      bodyCompressed: row.body_compressed === null ? null : String(row.body_compressed),
      revision: Number(row.revision),
      chars: Number(row.chars),
    };

    if (current.revision !== input.baseRevision) {
      insertChapterVersion(db, {
        bookId: input.bookId,
        idx: input.idx,
        revision: input.baseRevision + 1,
        title: input.title,
        body: input.body,
        bodyCompressed: input.bodyCompressed,
        chars,
        field: 'both',
        source: 'conflict',
      });
      return {
        ok: false,
        saved: false,
        conflict: true,
        revision: current.revision,
        title: current.title,
        body: current.body,
        bodyCompressed: current.bodyCompressed,
        chars: current.chars,
      };
    }

    const titleChanged = current.title !== input.title;
    const bodyChanged = current.body !== input.body;
    const compressedChanged = (current.bodyCompressed ?? '') !== (input.bodyCompressed ?? '');

    if (!titleChanged && !bodyChanged && !compressedChanged) {
      return {
        ok: true,
        saved: false,
        revision: current.revision,
        title: current.title,
        body: current.body,
        bodyCompressed: current.bodyCompressed,
        chars: current.chars,
      };
    }

    const revision = current.revision + 1;
    const finalChars = bodyChanged ? chars : current.chars;

    let finalCompressionRatio: number | null = null;
    if (compressedChanged && input.bodyCompressed === null) {
      finalCompressionRatio = 1;
    } else if (input.bodyCompressed !== null && (bodyChanged || compressedChanged)) {
      finalCompressionRatio = compressionRatio;
    }

    const sets = ['title = ?', 'revision = ?'];
    const values: (string | number | null)[] = [input.title, revision];

    if (bodyChanged) {
      sets.push('body = ?', 'chars = ?', 'compression_ratio_max = ?');
      values.push(input.body, chars, ratioMax);
    }
    if (compressedChanged) {
      sets.push('body_compressed = ?');
      values.push(input.bodyCompressed);
    }
    if (finalCompressionRatio !== null) {
      sets.push('compression_ratio = ?');
      values.push(finalCompressionRatio);
    }

    values.push(input.bookId, input.idx);
    db.prepare(`UPDATE chapters SET ${sets.join(', ')} WHERE book_id = ? AND idx = ?`).run(...values);

    const lastVersion = db
      .prepare(
        `SELECT created_at, chars
           FROM chapter_versions
          WHERE book_id = ? AND idx = ? AND source = 'auto'
          ORDER BY revision DESC
          LIMIT 1`,
      )
      .get(input.bookId, input.idx) as { created_at: string; chars: number } | undefined;

    const elapsed = lastVersion ? Date.now() - Date.parse(lastVersion.created_at) : Infinity;
    const changedChars = lastVersion ? Math.abs(chars - Number(lastVersion.chars)) : Infinity;
    if (elapsed >= VERSION_SNAPSHOT_MIN_MS || changedChars >= VERSION_SNAPSHOT_MIN_CHARS) {
      insertChapterVersion(db, {
        bookId: input.bookId,
        idx: input.idx,
        revision,
        title: input.title,
        body: input.body,
        bodyCompressed: input.bodyCompressed,
        chars,
        field:
          bodyChanged && compressedChanged
            ? 'both'
            : compressedChanged
              ? 'body_compressed'
              : 'body',
        source: 'auto',
      });
    }

    db.prepare(
      `UPDATE books
          SET total_chars = (SELECT COALESCE(SUM(chars), 0) FROM chapters WHERE book_id = ?),
              updated_at = ?
        WHERE id = ?`,
    ).run(input.bookId, nowIso(), input.bookId);

    for (const event of input.sourceEvents ?? []) {
      insertWritingEvent(db, {
        bookId: input.bookId,
        idx: input.idx,
        source: event.source,
        chars: event.chars,
        note: event.note,
      });
    }

    return {
      ok: true,
      saved: true,
      revision,
      title: input.title,
      body: input.body,
      bodyCompressed: input.bodyCompressed,
      chars: finalChars,
    };
  });
}

function transaction<T>(db: DatabaseSync, fn: () => T): T {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}
