#!/usr/bin/env node
/**
 * 命令行分章工具，与网页上传共用同一份解析实现。
 *
 * 用法：
 *   node scripts/parse-novel.ts storage/异能末世1.txt
 *   node scripts/parse-novel.ts storage/异能末世1.txt --out data/books/foo.json
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';
import { chapterLabel, parseNovelText, type ChapterKind } from '../src/server/parse/novel.ts';

function parseArgs(argv: string[]) {
  const args = argv.slice(2);
  const input = args.find((a) => !a.startsWith('--'));
  const i = args.indexOf('--out');
  return { input, out: i >= 0 ? args[i + 1] : null };
}

async function main() {
  const { input, out } = parseArgs(process.argv);
  if (!input) {
    console.error('用法: node scripts/parse-novel.ts <文件路径> [--out 输出路径]');
    process.exit(1);
  }

  const absIn = resolve(input);
  const text = await readFile(absIn, 'utf8');
  const data = parseNovelText(text, basename(absIn));
  const { novel, chapters, warnings } = data;

  const outPath = resolve(
    out || join('data', 'books', `${novel.nameFromFile}.json`),
  );
  await mkdir(dirname(outPath), { recursive: true });
  await writeFile(outPath, JSON.stringify(data), 'utf8');

  const first = chapters[0];
  const last = chapters[chapters.length - 1];
  const empty = chapters.filter((c) => c.chars === 0);
  const gaps = chapters.filter((c) => c.numberGap);
  const periodRejected = warnings.filter((w) => w.kind === 'period-ending');

  console.log(`书名        ${novel.name}${novel.totalVolumes > 0 ? `（${novel.totalVolumes} 卷）` : ''}`);
  console.log(`章节总数    ${novel.totalChapters}`);
  console.log(`正文总字数  ${novel.totalChars.toLocaleString()}`);
  const labelOf = (c?: { kind: string; number: number | null }) =>
    c ? chapterLabel(c.kind as ChapterKind, c.number) : '';
  console.log(`首章        ${labelOf(first)} ${first?.title}`);
  console.log(`末章        ${labelOf(last)} ${last?.title}`);
  console.log(`空正文章节  ${empty.length}`);
  console.log(`编号断档章节 ${gaps.length}`);
  for (const c of gaps.slice(0, 5)) {
    console.log(
      `  ${labelOf(c)} 期望 ${c.numberGap?.expected}，实际 ${c.numberGap?.actual}（已按新编号继续）`,
    );
  }
  console.log(`被句号挡下   ${periodRejected.length}`);
  for (const w of periodRejected.slice(0, 5)) {
    console.log(`  行${w.line} 编号${w.actual}「${w.candidateTitle}」: ${w.text}`);
  }
  console.log(`输出文件    ${outPath}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
