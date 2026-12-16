import { randomBytes } from 'node:crypto';
import { cache } from 'react';
import { getDb, nowIso, withTransaction } from './db.ts';
import type { ChapterKind, NovelData, Warning } from './parse/novel.ts';
import { buildFullChapterTitle } from './parse/chapter-title.ts';
import { countDialogueChars } from './text-metrics.ts';
import { ensureJobErrorsTable, listJobErrors, replaceJobErrors } from './job-errors.ts';
import { ensureCompressionJobsTable } from './compression-jobs.ts';
import { recordWritingEvent } from './writing-stats.ts';

export const DEFAULT_RATIO_MAX = 0.4;
export const DEFAULT_RATIO_MIN = 0.1;

/**
 * 本章适用的压缩率上限：
 * 对话（含引号）占比高时，正文能压的空间就小，取「书配置上限」与「对话占比」中较大者。
 * 例如对话占 55%，那么这一章最多只能压到 55%，否则会把对话删掉。
 */
export function chapterRatioMax(
  body: string,
  chars: number,
  bookRatioMax: number,
): number {
  const dialogue = countDialogueChars(body);
  const ratio = chars > 0 ? dialogue / chars : 0;
  return Math.min(1, Math.max(bookRatioMax, Number(ratio.toFixed(4))));
}

export type BookType = 'work' | 'shelf';

export interface BookSummary {
  id: string;
  bookType: BookType;
  name: string;
  author: string | null;
  totalChapters: number;
  totalChars: number;
  totalVolumes: number;
  warningsCount: number;
  createdAt: string;
}

export interface BookMeta extends BookSummary {
  nameSource: 'text' | 'filename';
  nameFromFile: string;
  sourceFile: string;
  volumes: string[];
  frontMatter: string;
  /** 章节浓缩默认上限（0–1），必须大于下限 */
  ratioMax: number;
  /** 章节浓缩默认下限（0–1） */
  ratioMin: number;
  updatedAt: string;
}

export type ChapterWorkflowStatus = 'draft' | 'writing' | 'review' | 'done';

export interface ChapterLite {
  idx: number;
  kind: ChapterKind;
  title: string;
  chars: number;
  volumeIdx: number | null;
  workflowStatus: ChapterWorkflowStatus;
  gapExpected: number | null;
  /** 本章适用的压缩率上限（对话多时会被抬高） */
  ratioMax: number;
  /** 本章适用的压缩率下限 */
  ratioMin: number;
}

export interface ChapterDetail extends ChapterLite {
  body: string;
  revision: number;
}

export type ChapterDraftSaveResult = {
  ok: boolean;
  conflict?: boolean;
  saved: boolean;
  revision: number;
  title: string;
  body: string;
  bodyCompressed: string | null;
  chars: number;
};

/** 16 位小写十六进制 ID（64 bit） */
export function randomBookId(): string {
  return randomBytes(8).toString('hex');
}

function uniqueBookId(): string {
  const db = getDb();
  const exists = db.prepare('SELECT 1 FROM books WHERE id = ?');
  for (let i = 0; i < 5; i += 1) {
    const id = randomBookId();
    if (!exists.get(id)) return id;
  }
  throw new Error('生成书籍 ID 失败：连续 5 次碰撞');
}

function parseVolumes(raw: unknown): string[] {
  if (typeof raw !== 'string' || raw === '') return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.map(String) : [];
  } catch {
    return [];
  }
}

export const listBooks = cache(async (): Promise<BookSummary[]> => {
  const rows = getDb()
    .prepare(
      `SELECT id, book_type, name, author, total_chapters, total_chars, total_volumes, warnings_count, created_at
         FROM books
        ORDER BY updated_at DESC`,
    )
    .all() as Record<string, unknown>[];

  return rows.map((r) => ({
    id: String(r.id),
    bookType: (r.book_type === 'work' ? 'work' : 'shelf') as BookType,
    name: String(r.name),
    author: r.author === null ? null : String(r.author),
    totalChapters: Number(r.total_chapters),
    totalChars: Number(r.total_chars),
    totalVolumes: Number(r.total_volumes),
    warningsCount: Number(r.warnings_count),
    createdAt: String(r.created_at),
  }));
});

export const getBookMeta = cache(async (id: string): Promise<BookMeta | null> => {
  const r = getDb().prepare('SELECT * FROM books WHERE id = ?').get(id) as
    | Record<string, unknown>
    | undefined;
  if (!r) return null;

  return {
    id: String(r.id),
    bookType: (r.book_type === 'work' ? 'work' : 'shelf') as BookType,
    name: String(r.name),
    author: r.author === null ? null : String(r.author),
    nameSource: String(r.name_source) as 'text' | 'filename',
    nameFromFile: String(r.name_from_file),
    sourceFile: String(r.source_file),
    totalChapters: Number(r.total_chapters),
    totalChars: Number(r.total_chars),
    totalVolumes: Number(r.total_volumes),
    volumes: parseVolumes(r.volumes_json),
    warningsCount: Number(r.warnings_count),
    frontMatter: String(r.front_matter ?? ''),
    ratioMax: Number(r.compression_ratio_max ?? 0.4),
    ratioMin: Number(r.compression_ratio_min ?? 0.1),
    createdAt: String(r.created_at),
    updatedAt: String(r.updated_at),
  };
});

/** 更新单章：类型、完整标题与正文 */
export async function updateChapter(
  bookId: string,
  idx: number,
  fields: { kind: ChapterKind; title: string; body: string },
): Promise<void> {
  const db = getDb();
  const chars = fields.body.replace(/\s/g, '').length;

  const bookRow = db
    .prepare('SELECT compression_ratio_max FROM books WHERE id = ?')
    .get(bookId) as { compression_ratio_max?: number } | undefined;
  const bookMax = Number(bookRow?.compression_ratio_max ?? DEFAULT_RATIO_MAX);

  withTransaction(db, () => {
    db.prepare(
      `UPDATE chapters
          SET kind = ?, title = ?, body = ?, chars = ?,
              compression_ratio_max = ?
        WHERE book_id = ? AND idx = ?`,
    ).run(
      fields.kind,
      fields.title,
      fields.body,
      chars,
      chapterRatioMax(fields.body, chars, bookMax),
      bookId,
      idx,
    );

    db.prepare(
      `UPDATE books
          SET total_chars = (SELECT COALESCE(SUM(chars), 0) FROM chapters WHERE book_id = ?),
              updated_at  = ?
        WHERE id = ?`,
    ).run(bookId, nowIso(), bookId);
  });
}

const VERSION_SNAPSHOT_MIN_MS = 5 * 60 * 1000;
const VERSION_SNAPSHOT_MIN_CHARS = 200;

function insertChapterVersion(
  db: ReturnType<typeof getDb>,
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

export async function saveChapterDraft(input: {
  bookId: string;
  idx: number;
  title: string;
  body: string;
  bodyCompressed: string | null;
  baseRevision: number;
}): Promise<ChapterDraftSaveResult> {
  const db = getDb();
  const chars = input.body.replace(/\s/g, '').length;
  const compressedChars = input.bodyCompressed?.replace(/\s/g, '').length ?? 0;

  const bookRow = db
    .prepare('SELECT compression_ratio_max FROM books WHERE id = ?')
    .get(input.bookId) as { compression_ratio_max?: number } | undefined;
  const bookMax = Number(bookRow?.compression_ratio_max ?? DEFAULT_RATIO_MAX);
  const ratioMax = chapterRatioMax(input.body, chars, bookMax);
  const compressionRatio =
    chars > 0 ? Math.min(1, Math.max(0.01, compressedChars / chars)) : 1;

  return withTransaction(db, () => {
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

    if (!row) {
      throw new Error('章节不存在');
    }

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
        conflict: true,
        saved: false,
        revision: current.revision,
        title: current.title,
        body: current.body,
        bodyCompressed: current.bodyCompressed,
        chars: current.chars,
      };
    }

    const titleChanged = current.title !== input.title;
    const bodyChanged = current.body !== input.body;
    const compressedChanged =
      (current.bodyCompressed ?? '') !== (input.bodyCompressed ?? '');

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

    if (bodyChanged) {
      recordWritingEvent({
        bookId: input.bookId,
        idx: input.idx,
        source: 'manual',
        chars: Math.max(0, chars - current.chars),
        note: '正文输入',
      });
    }

    if (compressedChanged && input.bodyCompressed !== null) {
      recordWritingEvent({
        bookId: input.bookId,
        idx: input.idx,
        source: 'manual',
        chars: Math.max(
          0,
          (input.bodyCompressed ?? '').replace(/\s/g, '').length -
            (current.bodyCompressed ?? '').replace(/\s/g, '').length,
        ),
        note: '手工编辑浓缩正文',
      });
    }

    const revision = current.revision + 1;
    const finalChars = bodyChanged ? chars : current.chars;

    let finalCompressionRatio: number | null = null;
    if (compressedChanged && input.bodyCompressed === null) {
      finalCompressionRatio = 1;
    } else if (
      input.bodyCompressed !== null &&
      (bodyChanged || compressedChanged)
    ) {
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
    db.prepare(
      `UPDATE chapters
          SET ${sets.join(', ')}
        WHERE book_id = ? AND idx = ?`,
    ).run(...values);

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
        field: bodyChanged && compressedChanged ? 'both' : compressedChanged ? 'body_compressed' : 'body',
        source: 'auto',
      });
    }

    db.prepare(
      `UPDATE books
          SET total_chars = (SELECT COALESCE(SUM(chars), 0) FROM chapters WHERE book_id = ?),
              updated_at = ?
        WHERE id = ?`,
    ).run(input.bookId, nowIso(), input.bookId);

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

export async function addVolume(
  bookId: string,
  rawName: string,
): Promise<number> {
  const db = getDb();
  const book = await getBookMeta(bookId);
  if (!book) throw new Error('书籍不存在');

  const name = rawName.trim() || `第${book.volumes.length + 1}卷`;
  const volumes = [...book.volumes, name];

  withTransaction(db, () => {
    db.prepare(
      `UPDATE books
          SET volumes_json = ?, total_volumes = ?, updated_at = ?
        WHERE id = ?`,
    ).run(JSON.stringify(volumes), volumes.length, nowIso(), bookId);
  });

  return volumes.length;
}

export async function deleteVolume(bookId: string, volumeIdx: number): Promise<void> {
  const db = getDb();
  const book = await getBookMeta(bookId);
  if (!book || !Number.isInteger(volumeIdx) || volumeIdx < 1 || volumeIdx > book.volumes.length) {
    return;
  }

  const volumes = book.volumes.filter((_, index) => index + 1 !== volumeIdx);

  withTransaction(db, () => {
    db.prepare('UPDATE chapters SET volume_idx = NULL WHERE book_id = ? AND volume_idx = ?').run(
      bookId,
      volumeIdx,
    );
    db.prepare(
      'UPDATE chapters SET volume_idx = volume_idx - 1 WHERE book_id = ? AND volume_idx > ?',
    ).run(bookId, volumeIdx);
    db.prepare(
      `UPDATE books
          SET volumes_json = ?, total_volumes = ?, updated_at = ?
        WHERE id = ?`,
    ).run(
      volumes.length ? JSON.stringify(volumes) : null,
      volumes.length,
      nowIso(),
      bookId,
    );
  });
}

export async function setChapterWorkflowStatus(
  bookId: string,
  idx: number,
  status: ChapterWorkflowStatus,
): Promise<void> {
  const db = getDb();
  db.prepare(
    'UPDATE chapters SET workflow_status = ? WHERE book_id = ? AND idx = ?',
  ).run(status, bookId, idx);
}

/**
 * 新建一章，返回新的 idx。
 * 指定 targetIdx 时插入到该位置：>= targetIdx 的章节整体后移一位；
 * 不指定则追加到末尾。
 */
export async function createChapter(
  bookId: string,
  targetIdx?: number | null,
  fields?: {
    kind?: ChapterKind;
    title?: string;
    body?: string;
    volumeIdx?: number | null;
  },
): Promise<number> {
  const db = getDb();

  return withTransaction(db, () => {
    let idx: number;

    if (targetIdx && Number.isInteger(targetIdx) && targetIdx > 0) {
      idx = targetIdx;
      // 先挪到负数区，避开 UNIQUE(book_id, idx) 的瞬时冲突
      db.prepare('UPDATE chapters SET idx = -idx WHERE book_id = ? AND idx >= ?').run(
        bookId,
        idx,
      );
      db.prepare('UPDATE chapters SET idx = -idx + 1 WHERE book_id = ? AND idx <= ?').run(
        bookId,
        -idx,
      );
    } else {
      const row = db
        .prepare('SELECT COALESCE(MAX(idx), 0) AS maxIdx FROM chapters WHERE book_id = ?')
        .get(bookId) as { maxIdx: number } | undefined;
      idx = Number(row?.maxIdx ?? 0) + 1;
    }

    const kind = fields?.kind ?? 'chapter';
    const title = buildFullChapterTitle(String(fields?.title ?? ''), idx, kind);
    const body = fields?.body ?? '';
    const chars = body.replace(/\s/g, '').length;
    const volumeIdx = fields?.volumeIdx ?? null;

    const bookRow = db
      .prepare('SELECT compression_ratio_max FROM books WHERE id = ?')
      .get(bookId) as { compression_ratio_max?: number } | undefined;
    const bookMax = Number(bookRow?.compression_ratio_max ?? DEFAULT_RATIO_MAX);

    db.prepare(
      `INSERT INTO chapters
         (book_id, idx, volume_idx, kind, title, body, chars,
          compression_ratio_max, compression_ratio_min)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      bookId,
      idx,
      volumeIdx,
      kind,
      title,
      body,
      chars,
      chapterRatioMax(body, chars, bookMax),
      DEFAULT_RATIO_MIN,
    );

    db.prepare(
      `UPDATE books
          SET total_chapters = (SELECT COUNT(*) FROM chapters WHERE book_id = ?),
              total_chars    = (SELECT COALESCE(SUM(chars), 0) FROM chapters WHERE book_id = ?),
              updated_at     = ?
        WHERE id = ?`,
    ).run(bookId, bookId, nowIso(), bookId);

    return idx;
  });
}

/** 删除章节，并把后面的章节顺次前移，保持 idx 连续 */
export async function deleteChapter(bookId: string, idx: number): Promise<void> {
  const db = getDb();
  withTransaction(db, () => {
    db.prepare('DELETE FROM chapters WHERE book_id = ? AND idx = ?').run(bookId, idx);

    // 后续章节前移：直接 idx-1 会与尚未移动的相邻行撞唯一约束，
    // 先整体挪到负数区再翻回来。
    db.prepare('UPDATE chapters SET idx = -idx WHERE book_id = ? AND idx > ?').run(
      bookId,
      idx,
    );
    db.prepare('UPDATE chapters SET idx = -idx - 1 WHERE book_id = ? AND idx <= ?').run(
      bookId,
      -idx - 1,
    );
    db.prepare(
      `UPDATE books
          SET total_chapters = (SELECT COUNT(*) FROM chapters WHERE book_id = ?),
              total_chars    = (SELECT COALESCE(SUM(chars), 0) FROM chapters WHERE book_id = ?),
              updated_at     = ?
        WHERE id = ?`,
    ).run(bookId, bookId, nowIso(), bookId);
  });
}

/** 与相邻章节交换位置，dir = -1 上移，1 下移；返回新的 idx */
export async function moveChapter(
  bookId: string,
  idx: number,
  dir: -1 | 1,
): Promise<number> {
  const db = getDb();

  // 取相邻的「已存在」章节，容忍 idx 存在空洞
  const neighbour =
    dir === -1
      ? db
          .prepare(
            'SELECT idx FROM chapters WHERE book_id = ? AND idx < ? ORDER BY idx DESC LIMIT 1',
          )
          .get(bookId, idx)
      : db
          .prepare(
            'SELECT idx FROM chapters WHERE book_id = ? AND idx > ? ORDER BY idx ASC LIMIT 1',
          )
          .get(bookId, idx);

  if (!neighbour) return idx;
  const target = Number((neighbour as { idx: number }).idx);

  // UNIQUE(book_id, idx) 不允许直接互换，先挪到一个临时负数位置
  withTransaction(db, () => {
    db.prepare('UPDATE chapters SET idx = ? WHERE book_id = ? AND idx = ?').run(
      -idx,
      bookId,
      idx,
    );
    db.prepare('UPDATE chapters SET idx = ? WHERE book_id = ? AND idx = ?').run(
      idx,
      bookId,
      target,
    );
    db.prepare('UPDATE chapters SET idx = ? WHERE book_id = ? AND idx = ?').run(
      target,
      bookId,
      -idx,
    );
  });

  return target;
}

export type ChapterTreeOrderItem = {
  idx: number;
  volumeIdx: number | null;
};

/** 按传入顺序重排全书章节；volumes 是新的卷名顺序。 */
export async function reorderChapterTree(
  bookId: string,
  chapters: ChapterTreeOrderItem[],
  volumes: string[],
): Promise<Record<number, number>> {
  const db = getDb();

  return withTransaction(db, () => {
    const rows = db
      .prepare('SELECT idx FROM chapters WHERE book_id = ?')
      .all(bookId) as { idx: number }[];
    const existing = new Set(rows.map((row) => Number(row.idx)));
    const incoming = chapters.map((chapter) => Number(chapter.idx));

    if (
      incoming.length !== existing.size ||
      new Set(incoming).size !== incoming.length ||
      incoming.some((idx) => !existing.has(idx))
    ) {
      throw new Error('章节顺序不完整');
    }
    if (volumes.some((name) => !String(name).trim())) {
      throw new Error('卷名不能为空');
    }

    const mapping = new Map<number, number>();
    chapters.forEach((chapter, position) => {
      mapping.set(Number(chapter.idx), position + 1);
    });

    const moveChapter = db.prepare(
      'UPDATE chapters SET idx = ?, volume_idx = ? WHERE book_id = ? AND idx = ?',
    );
    for (const chapter of chapters) {
      const newIdx = mapping.get(chapter.idx)!;
      moveChapter.run(-newIdx, chapter.volumeIdx, bookId, chapter.idx);
    }
    db.prepare('UPDATE chapters SET idx = -idx WHERE book_id = ? AND idx < 0').run(bookId);

    const moveVersion = db.prepare(
      'UPDATE chapter_versions SET idx = ? WHERE book_id = ? AND idx = ?',
    );
    for (const [oldIdx, newIdx] of mapping) {
      moveVersion.run(-newIdx, bookId, oldIdx);
    }
    db.prepare(
      'UPDATE chapter_versions SET idx = -idx WHERE book_id = ? AND idx < 0',
    ).run(bookId);

    db.prepare(
      `UPDATE books
          SET volumes_json = ?, total_volumes = ?, updated_at = ?
        WHERE id = ?`,
    ).run(
      volumes.length ? JSON.stringify(volumes) : null,
      volumes.length,
      nowIso(),
      bookId,
    );

    return Object.fromEntries(mapping);
  });
}

/**
 * 清理旧的解析告警。
 *
 * number 字段已删除，章节顺序完全由 idx 决定，不再有"解析编号断档"。
 * 章节被编辑、移动、删除、新建后调用，避免历史告警残留。
 */
export async function recomputeWarnings(bookId: string): Promise<number> {
  const db = getDb();

  replaceJobErrors(bookId, 'parse', []);

  db.prepare(
    `UPDATE books SET warnings_count = 0, warnings_json = NULL, updated_at = ? WHERE id = ?`,
  ).run(nowIso(), bookId);

  return 0;
}

/** 删除整本书及其全部章节，不可恢复 */
export async function deleteBook(bookId: string): Promise<void> {
  const db = getDb();
  ensureJobErrorsTable();
  ensureCompressionJobsTable();

  withTransaction(db, () => {
    db.prepare('DELETE FROM job_errors WHERE book_id = ?').run(bookId);
    db.prepare('DELETE FROM compression_jobs WHERE book_id = ?').run(bookId);
    db.prepare('DELETE FROM chapters WHERE book_id = ?').run(bookId);
    db.prepare('DELETE FROM books WHERE id = ?').run(bookId);
  });
}

/** 手工修正书籍信息 */
export async function updateBookMeta(
  id: string,
  fields: {
    name: string;
    author: string | null;
    volumes: string[];
    ratioMax: number;
    ratioMin: number;
  },
): Promise<void> {
  // 最后一道防线：上限必须严格大于下限
  if (!(fields.ratioMax > fields.ratioMin)) {
    throw new Error('压缩率上限必须大于下限');
  }

  const db = getDb();

  withTransaction(db, () => {
    db.prepare(
      `UPDATE books
          SET name = ?, author = ?, total_volumes = ?, volumes_json = ?,
              compression_ratio_max = ?, compression_ratio_min = ?, updated_at = ?
        WHERE id = ?`,
    ).run(
      fields.name,
      fields.author,
      fields.volumes.length,
      fields.volumes.length > 0 ? JSON.stringify(fields.volumes) : null,
      fields.ratioMax,
      fields.ratioMin,
      nowIso(),
      id,
    );

    // 书的区间改了，各章的上限跟着重算（仍取「书上限」与「对话占比」的较大者）
    const rows = db
      .prepare('SELECT idx, body, chars FROM chapters WHERE book_id = ?')
      .all(id) as { idx: number; body: string; chars: number }[];

    const updateChapterRatio = db.prepare(
      `UPDATE chapters
          SET compression_ratio_max = ?, compression_ratio_min = ?
        WHERE book_id = ? AND idx = ?`,
    );

    for (const row of rows) {
      updateChapterRatio.run(
        chapterRatioMax(String(row.body), Number(row.chars), fields.ratioMax),
        fields.ratioMin,
        id,
        Number(row.idx),
      );
    }
  });
}

/** 解析告警明细，详情页用 */
export interface WarningView extends Warning {
  /** job_errors.id，用于显式删除 */
  id: number;
  code: string;
  status: 'open' | 'resolved';
  occurrences: number;
  lastSeenAt: string;
  resolvedAt: string | null;
  resolution: string | null;
}

export async function getBookWarnings(id: string): Promise<WarningView[]> {
  const rows = await listJobErrors(id, 'parse');

  return rows.map((row) => {
    const detail = (row.detail ?? {}) as Partial<Warning>;
    return {
      id: row.id,
      code: row.code,
      status: row.status,
      occurrences: row.occurrences,
      lastSeenAt: row.lastSeenAt,
      resolvedAt: row.resolvedAt,
      resolution: row.resolution,
      kind: (detail.kind ?? row.code) as Warning['kind'],
      line: detail.line ?? row.idx ?? 0,
      expected: detail.expected ?? null,
      actual: detail.actual ?? 0,
      candidateTitle: detail.candidateTitle,
      text: detail.text ?? row.message,
    };
  });
}

export async function listCompressionChapterStatus(
  bookId: string,
): Promise<{ idx: number; compressed: boolean }[]> {
  const rows = getDb()
    .prepare(
      `SELECT idx, body_compressed IS NOT NULL AND length(body_compressed) > 0 AS compressed
         FROM chapters
        WHERE book_id = ?
        ORDER BY idx ASC`,
    )
    .all(bookId) as { idx: number; compressed: number }[];
  return rows.map((row) => ({
    idx: Number(row.idx),
    compressed: Number(row.compressed) === 1,
  }));
}

/** 目录用：只取轻字段，不读正文 */
export const listChapters = cache(async (bookId: string): Promise<ChapterLite[]> => {
  const rows = getDb()
    .prepare(
      `SELECT idx, kind, title, chars, volume_idx, workflow_status, gap_expected,
              compression_ratio_max, compression_ratio_min
         FROM chapters
        WHERE book_id = ?
        ORDER BY idx ASC`,
    )
    .all(bookId) as Record<string, unknown>[];

  return rows.map((r) => ({
    idx: Number(r.idx),
    kind: String(r.kind) as ChapterKind,
    title: String(r.title),
    chars: Number(r.chars),
    volumeIdx: r.volume_idx === null ? null : Number(r.volume_idx),
    workflowStatus: (r.workflow_status === 'writing' ||
    r.workflow_status === 'review' ||
    r.workflow_status === 'done'
      ? r.workflow_status
      : 'draft') as ChapterWorkflowStatus,
    gapExpected: r.gap_expected === null ? null : Number(r.gap_expected),
    ratioMax: Number(r.compression_ratio_max ?? DEFAULT_RATIO_MAX),
    ratioMin: Number(r.compression_ratio_min ?? DEFAULT_RATIO_MIN),
  }));
});

export async function getChapter(bookId: string, idx: number): Promise<ChapterDetail | null> {
  const r = getDb()
    .prepare(
      `SELECT idx, kind, title, chars, volume_idx, workflow_status, gap_expected, body, revision,
              compression_ratio_max, compression_ratio_min
         FROM chapters
        WHERE book_id = ? AND idx = ?`,
    )
    .get(bookId, idx) as Record<string, unknown> | undefined;
  if (!r) return null;

  return {
    idx: Number(r.idx),
    kind: String(r.kind) as ChapterKind,
    title: String(r.title),
    chars: Number(r.chars),
    volumeIdx: r.volume_idx === null ? null : Number(r.volume_idx),
    workflowStatus: (r.workflow_status === 'writing' ||
    r.workflow_status === 'review' ||
    r.workflow_status === 'done'
      ? r.workflow_status
      : 'draft') as ChapterWorkflowStatus,
    gapExpected: r.gap_expected === null ? null : Number(r.gap_expected),
    revision: Number(r.revision ?? 0),
    ratioMax: Number(r.compression_ratio_max ?? DEFAULT_RATIO_MAX),
    ratioMin: Number(r.compression_ratio_min ?? DEFAULT_RATIO_MIN),
    body: String(r.body),
  };
}

/** 新建一部空作品：书 + 第一卷 + 第1章，返回书 ID。 */
export async function createWork(input: {
  name: string;
  author?: string | null;
  intro?: string;
}): Promise<string> {
  const db = getDb();
  const id = uniqueBookId();
  const now = nowIso();
  const name = input.name.trim();
  const author = input.author?.trim() || null;
  const volumes = ['第一卷'];

  withTransaction(db, () => {
    db.prepare(
      `INSERT INTO books
         (id, book_type, name, author, name_source, name_from_file, source_file,
          total_chapters, total_chars, total_volumes, volumes_json,
          front_matter, created_at, updated_at)
       VALUES (?, 'work', ?, ?, 'text', ?, 'manual', 1, 0, 1, ?, ?, ?, ?)`,
    ).run(
      id,
      name,
      author,
      name,
      JSON.stringify(volumes),
      input.intro?.trim() || null,
      now,
      now,
    );

    db.prepare(
      `INSERT INTO chapters
         (book_id, idx, volume_idx, kind, title, body, chars,
          compression_ratio_max, compression_ratio_min)
       VALUES (?, 1, 1, 'chapter', ?, '', 0, ?, ?)`,
    ).run(id, buildFullChapterTitle('', 1, 'chapter'), DEFAULT_RATIO_MAX, DEFAULT_RATIO_MIN);
  });

  return id;
}

/** 写入一本书及其全部章节，返回新书 ID */
export async function saveBook(data: NovelData): Promise<string> {
  const db = getDb();
  const id = uniqueBookId();
  const now = nowIso();

  const insertBook = db.prepare(
    `INSERT INTO books
       (id, book_type, name, author, name_source, name_from_file, source_file,
        total_chapters, total_chars, total_volumes, volumes_json,
        warnings_count, warnings_json, front_matter, created_at, updated_at)
     VALUES (?, 'shelf', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );

  const insertChapter = db.prepare(
    `INSERT INTO chapters
       (book_id, idx, volume_idx, kind, title, body, chars,
        compression_ratio_max, compression_ratio_min, gap_expected)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );

  withTransaction(db, () => {
    insertBook.run(
      id,
      data.novel.name,
      data.novel.author ?? null,
      data.novel.nameSource,
      data.novel.nameFromFile,
      data.novel.sourceFile,
      data.novel.totalChapters,
      data.novel.totalChars,
      data.novel.totalVolumes,
      data.novel.volumes.length > 0 ? JSON.stringify(data.novel.volumes) : null,
      data.novel.warningsCount,
      null,
      data.novel.frontMatter || null,
      now,
      now,
    );

    for (const c of data.chapters) {
      insertChapter.run(
        id,
        c.index,
        c.volumeIdx ?? null,
        c.kind,
        buildFullChapterTitle(c.title, c.index, c.kind),
        c.body,
        c.chars,
        chapterRatioMax(c.body, c.chars, DEFAULT_RATIO_MAX),
        DEFAULT_RATIO_MIN,
        c.numberGap?.expected ?? null,
      );
    }

    // 章节已插入后再写解析告警，便于给告警绑定 chapter_id
    const chapterIdByIndex = new Map(
      (
        db.prepare('SELECT id, idx FROM chapters WHERE book_id = ?').all(id) as {
          id: number;
          idx: number;
        }[]
      ).map((row) => [Number(row.idx), Number(row.id)]),
    );

    replaceJobErrors(
      id,
      'parse',
      data.warnings.map((w) => ({
        jobType: 'parse' as const,
        bookId: id,
        chapterId: chapterIdByIndex.get(w.line) ?? null,
        idx: w.line,
        code: w.kind,
        message: w.text,
        detail: w,
      })),
    );
  });

  return id;
}

/** 格式化数字，如 2405123 -> 240.5 万字 */
export function formatCount(n: number): string {
  if (n >= 10000) return `${(n / 10000).toFixed(1)} 万字`;
  return `${n} 字`;
}
