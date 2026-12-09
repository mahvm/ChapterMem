import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { cache } from 'react';
import { connection } from 'next/server';

export type Chapter = {
  index: number;
  number: number | null;
  numberRaw: string;
  kind: 'chapter' | 'extra';
  label: string;
  title: string;
  body: string;
  chars: number;
  numberGap?: { expected: number | null; actual: number };
};

export type NovelMeta = {
  name: string;
  nameSource: 'text' | 'filename';
  nameFromFile: string;
  volume: number | null;
  sourceFile: string;
  totalChapters: number;
  totalChars: number;
  warningsCount: number;
  frontMatter: string;
};

export type NovelData = {
  novel: NovelMeta;
  warnings: unknown[];
  chapters: Chapter[];
};

const DATA_DIR = path.join(process.cwd(), 'data');

/**
 * 读取 data/ 下的第一部小说。
 * 用 React 的 cache 包一层，同一次请求内多次调用只读一次磁盘。
 */
export const getNovelData = cache(async (): Promise<NovelData | null> => {
  // 每个请求都重新读取，重新解析小说后无需重新构建
  await connection();

  try {
    const files = (await readdir(DATA_DIR)).filter((f) => f.endsWith('.json')).sort();
    if (files.length === 0) return null;

    const raw = await readFile(path.join(DATA_DIR, files[0]), 'utf8');
    return JSON.parse(raw) as NovelData;
  } catch {
    return null;
  }
});

/** 取单章；下标非法时返回 null */
export async function getChapter(index: number): Promise<Chapter | null> {
  const data = await getNovelData();
  if (!data) return null;
  return data.chapters.find((c) => c.index === index) ?? null;
}

/** 格式化数字，如 2405123 -> 240.5 万字 */
export function formatCount(n: number): string {
  if (n >= 10000) return `${(n / 10000).toFixed(1)} 万字`;
  return `${n} 字`;
}
