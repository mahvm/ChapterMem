#!/usr/bin/env node
/**
 * 把旧的 JSON 存储（data/books/*.json）导入 SQLite。
 *
 * 用法：
 *   node scripts/migrate-json.mts
 *   node scripts/migrate-json.mts --force   # 已存在的同名书也重新导入
 */
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { getDb } from '../src/server/db.ts';
import { saveBook } from '../src/server/books.ts';
import type { NovelData } from '../src/server/parse/novel.ts';
import { buildFullChapterTitle } from '../src/server/parse/chapter-title.ts';

const BOOKS_DIR = path.join(process.cwd(), 'data', 'books');

async function main() {
  const force = process.argv.includes('--force');

  const files = (await readdir(BOOKS_DIR).catch(() => [] as string[])).filter((f) =>
    f.endsWith('.json'),
  );
  if (files.length === 0) {
    console.log('没有找到 data/books/*.json，无需迁移');
    return;
  }

  const db = getDb();
  const exists = db.prepare(
    'SELECT 1 FROM books WHERE source_file = ? AND name = ? LIMIT 1',
  );

  let imported = 0;
  let skipped = 0;

  for (const file of files) {
    const raw = await readFile(path.join(BOOKS_DIR, file), 'utf8');
    const data = JSON.parse(raw) as NovelData;

    // 兼容旧版 JSON：补齐卷相关字段，删掉已废弃的 volume
    data.novel.author ??= null;
    data.novel.totalVolumes ??= 0;
    data.novel.volumes ??= [];
    delete (data.novel as unknown as Record<string, unknown>).volume;
    for (const c of data.chapters as unknown as Record<string, unknown>[]) {
      // 旧版结构：kind 只有 chapter/extra，另带 label
      if (c.kind === 'extra') {
        const label = String(c.label ?? '');
        c.kind = ['番外', '序章', '楔子', '尾声'].find((w) => label.startsWith(w)) ?? 'chapter';
      }

      if (typeof c.number === 'number') {
        c.title = buildFullChapterTitle(
          String(c.title ?? ''),
          c.number,
          c.kind as 'chapter' | '番外' | '序章' | '楔子' | '尾声',
        );
      }
      delete c.label;
      delete c.numberRaw;
      delete c.number;
      c.volumeIdx ??= null;
    }

    if (!force && exists.get(data.novel.sourceFile, data.novel.name)) {
      console.log(`跳过（已存在）  ${data.novel.name}`);
      skipped += 1;
      continue;
    }

    const id = await saveBook(data);
    imported += 1;
    console.log(
      `导入  ${data.novel.name.padEnd(20)} → ${id}  ${data.novel.totalChapters} 章 / ${data.novel.totalChars} 字`,
    );
  }

  const total = db.prepare('SELECT COUNT(*) AS n FROM books').get() as { n: number };
  const chapters = db.prepare('SELECT COUNT(*) AS n FROM chapters').get() as { n: number };

  console.log(`\n完成：导入 ${imported} 本，跳过 ${skipped} 本`);
  console.log(`数据库现有 ${total.n} 本书、${chapters.n} 章`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
