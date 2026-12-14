import { getDb } from './db.ts';
import { chapterLabel, type ChapterKind } from './parse/novel.ts';
import type { BookMeta } from './books.ts';

export type ExportKind = 'original' | 'compressed';

export interface ExportResult {
  text: string;
  exported: number;
  total: number;
}

export function parseChapterSelection(raw: string | null | undefined, max: number): number[] | null {
  const value = String(raw ?? '').trim();
  if (!value) return null;

  const chosen = new Set<number>();
  for (const part of value.split(/[,，]/).map((item) => item.trim()).filter(Boolean)) {
    const range = part.match(/^(\d+)\s*[-–~]\s*(\d+)$/);
    if (range) {
      const start = Number(range[1]);
      const end = Number(range[2]);
      if (start < 1 || end < start) throw new Error(`章节范围无效：${part}`);
      for (let idx = start; idx <= end; idx += 1) {
        if (idx > max) throw new Error(`章节序号超过总数：${idx}`);
        chosen.add(idx);
      }
      continue;
    }

    const single = Number(part);
    if (!Number.isInteger(single) || single < 1 || single > max) {
      throw new Error(`章节序号无效：${part}`);
    }
    chosen.add(single);
  }

  return [...chosen].sort((a, b) => a - b);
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

export function buildBookExport(
  book: BookMeta,
  kind: ExportKind,
  chapterSelection?: number[] | null,
): ExportResult {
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

  const selectedRows = chapterSelection
    ? rows.filter((row) => chapterSelection.includes(Number(row.idx)))
    : rows;
  const title = kind === 'compressed' ? `${book.name} · 浓缩版` : book.name;
  const parts: string[] = [title];

  if (book.author) parts.push(`作者：${book.author}`);
  if (kind === 'compressed') {
    parts.push(`已浓缩章节：${rows.length} / ${book.totalChapters}`);
  }
  parts.push('');

  for (const row of selectedRows) {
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
    exported: selectedRows.length,
    total: book.totalChapters,
  };
}

export function exportFilename(book: BookMeta, kind: ExportKind): string {
  const safeName = book.name.replace(/[\\/:*?"<>|]/g, '_').slice(0, 80) || 'book';
  const suffix = kind === 'compressed' ? '浓缩版' : '原文';
  return `${safeName}-${suffix}.txt`;
}
