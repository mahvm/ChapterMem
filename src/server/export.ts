import { getDb } from './db.ts';
import { chapterLabel, type ChapterKind } from './parse/novel.ts';
import type { BookMeta } from './books.ts';

export type ExportKind = 'original' | 'compressed';

export interface ExportResult {
  text: string;
  exported: number;
  total: number;
}

/** 去掉模型输出里自带的章节标题行，避免导出时重复 */
function stripLeadingHeading(text: string): string {
  const firstLine = text.split('\n', 1)[0]?.trim() ?? '';
  const normalized = firstLine.replace(/^#+\s*/, '');
  const looksLikeHeading =
    /^(第\s*[0-9一二三四五六七八九十百千零两]+\s*章|番外|序章|楔子|尾声)(\s|$)/.test(normalized);

  if (looksLikeHeading) {
    return text.slice(firstLine.length).replace(/^[\s\n]+/, '');
  }
  return text;
}

export function buildBookExport(book: BookMeta, kind: ExportKind): ExportResult {
  const db = getDb();
  const rows = db
    .prepare(
      `SELECT idx, kind, number, title, body, body_compressed
         FROM chapters
        WHERE book_id = ?
          ${kind === 'compressed' ? 'AND body_compressed IS NOT NULL' : ''}
        ORDER BY idx ASC`,
    )
    .all(book.id) as {
    idx: number;
    kind: string;
    number: number | null;
    title: string;
    body: string;
    body_compressed: string | null;
  }[];

  const title = kind === 'compressed' ? `${book.name} · 浓缩版` : book.name;
  const parts: string[] = [title];

  if (book.author) parts.push(`作者：${book.author}`);
  if (kind === 'compressed') {
    parts.push(`已浓缩章节：${rows.length} / ${book.totalChapters}`);
  }
  parts.push('');

  for (const row of rows) {
    const label = chapterLabel(
      row.kind as ChapterKind,
      row.number === null ? null : Number(row.number),
    );
    const chapterTitle = String(row.title ?? '').trim();
    const heading = chapterTitle ? `${label} ${chapterTitle}` : label;
    const raw = kind === 'compressed' ? String(row.body_compressed ?? '') : String(row.body);
    const body =
      kind === 'compressed' ? stripLeadingHeading(raw.trim()) : raw.trim();

    parts.push(heading, '', body, '');
  }

  return {
    text: parts.join('\n'),
    exported: rows.length,
    total: book.totalChapters,
  };
}

export function exportFilename(book: BookMeta, kind: ExportKind): string {
  const safeName = book.name.replace(/[\\/:*?"<>|]/g, '_').slice(0, 80) || 'book';
  const suffix = kind === 'compressed' ? '浓缩版' : '原文';
  return `${safeName}-${suffix}.txt`;
}
