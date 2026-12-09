import { mkdir, readdir, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { cache } from 'react';
import type { Chapter, NovelData } from './parse/novel.ts';

const DATA_DIR = path.join(process.cwd(), 'data');
const BOOKS_DIR = path.join(DATA_DIR, 'books');
const INDEX_FILE = path.join(DATA_DIR, 'index.json');

export interface BookSummary {
  slug: string;
  name: string;
  volume: number | null;
  totalChapters: number;
  totalChars: number;
  warningsCount: number;
  addedAt: string;
}

/** 把书名/文件名转成可用于 URL 的 slug，保留中文 */
export function toSlug(input: string): string {
  const base = input
    .replace(/\.[^.]+$/, '')
    .replace(/[\\/:*?"<>|\s]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
  return base || `book-${Date.now()}`;
}

function bookPath(slug: string): string {
  return path.join(BOOKS_DIR, `${slug}.json`);
}

async function ensureDirs(): Promise<void> {
  await mkdir(BOOKS_DIR, { recursive: true });
}

async function readIndex(): Promise<BookSummary[] | null> {
  try {
    const raw = await readFile(INDEX_FILE, 'utf8');
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as BookSummary[]) : null;
  } catch {
    return null;
  }
}

async function writeIndex(list: BookSummary[]): Promise<void> {
  await mkdir(DATA_DIR, { recursive: true });
  await writeFile(INDEX_FILE, JSON.stringify(list, null, 2), 'utf8');
}

async function readBookFile(file: string): Promise<NovelData | null> {
  try {
    return JSON.parse(await readFile(file, 'utf8')) as NovelData;
  } catch {
    return null;
  }
}

function summaryOf(slug: string, data: NovelData, addedAt: string): BookSummary {
  return {
    slug,
    name: data.novel.name,
    volume: data.novel.volume,
    totalChapters: data.novel.totalChapters,
    totalChars: data.novel.totalChars,
    warningsCount: data.novel.warningsCount,
    addedAt,
  };
}

/** 扫描目录重建索引，并把历史遗留在 data/ 根目录的书籍文件迁到 books/ */
async function rebuildIndex(): Promise<BookSummary[]> {
  await ensureDirs();
  const list: BookSummary[] = [];

  const legacy = (await readdir(DATA_DIR).catch(() => [] as string[])).filter(
    (f) => f.endsWith('.json') && f !== 'index.json',
  );
  for (const file of legacy) {
    await rename(path.join(DATA_DIR, file), path.join(BOOKS_DIR, file)).catch(() => {});
  }

  const files = (await readdir(BOOKS_DIR).catch(() => [] as string[])).filter((f) =>
    f.endsWith('.json'),
  );

  for (const file of files) {
    const slug = file.replace(/\.json$/, '');
    const data = await readBookFile(path.join(BOOKS_DIR, file));
    if (!data?.novel) continue;
    list.push(summaryOf(slug, data, new Date().toISOString()));
  }

  list.sort((a, b) => a.name.localeCompare(b.name, 'zh'));
  await writeIndex(list);
  return list;
}

export const listBooks = cache(async (): Promise<BookSummary[]> => {
  const cached = await readIndex();
  return cached && cached.length > 0 ? cached : rebuildIndex();
});

export const getBook = cache(async (slug: string): Promise<NovelData | null> => {
  const data = await readBookFile(bookPath(slug));
  return data?.novel ? data : null;
});

export async function getChapter(slug: string, index: number): Promise<Chapter | null> {
  const book = await getBook(slug);
  if (!book) return null;
  return book.chapters.find((c) => c.index === index) ?? null;
}

/** 保存一本书，并同步更新索引 */
export async function saveBook(slug: string, data: NovelData): Promise<void> {
  await ensureDirs();
  await writeFile(bookPath(slug), JSON.stringify(data), 'utf8');

  const index = (await readIndex()) ?? (await rebuildIndex());
  const rest = index.filter((b) => b.slug !== slug);
  rest.push(summaryOf(slug, data, new Date().toISOString()));
  rest.sort((a, b) => a.name.localeCompare(b.name, 'zh'));
  await writeIndex(rest);
}

/** 生成不冲突的 slug */
export async function uniqueSlug(base: string): Promise<string> {
  const index = await listBooks();
  const taken = new Set(index.map((b) => b.slug));
  const root = toSlug(base);
  if (!taken.has(root)) return root;

  for (let i = 2; i < 1000; i += 1) {
    const candidate = `${root}-${i}`;
    if (!taken.has(candidate)) return candidate;
  }
  return `${root}-${Date.now()}`;
}

/** 格式化数字，如 2405123 -> 240.5 万字 */
export function formatCount(n: number): string {
  if (n >= 10000) return `${(n / 10000).toFixed(1)} 万字`;
  return `${n} 字`;
}
