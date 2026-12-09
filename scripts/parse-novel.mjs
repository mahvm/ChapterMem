#!/usr/bin/env node
/**
 * 把整本小说 txt 切成章节，输出 JSON。
 *
 * 用法：
 *   node scripts/parse-novel.mjs storage/异能末世1.txt
 *   node scripts/parse-novel.mjs storage/异能末世1.txt --out data/novel.json
 */
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { basename, extname, dirname, join, resolve } from 'node:path';
import { cnToInt } from './lib/cn-number.mjs';

const NUM = '[0-9一二三四五六七八九十百千零两]';

// 标题必须独占一行：行首锚定 + 行尾锚定
const CHAPTER_RE = new RegExp(`^第\\s*(${NUM}+)\\s*章\\s*(.*)$`);
// 番外 / 序章 / 楔子 / 尾声，没有「章」字。
// 编号只认紧贴的阿拉伯数字（番外2），带空格的「番外 四圣兽」中「四」属于章名。
const EXTRA_RE = /^(番外|序章|楔子|尾声)([0-9]*)\s*(.*)$/;

function parseArgs(argv) {
  const args = argv.slice(2);
  const input = args.find((a) => !a.startsWith('--'));
  const i = args.indexOf('--out');
  const out = i >= 0 ? args[i + 1] : null;
  return { input, out };
}

/** 去掉章名前的冒号、顿号、连字符等分隔符 */
function cleanTitle(s) {
  return s.replace(/^[：:、·・.,，\-—_]+/, '').trim();
}

/** 从文件名推断卷号与备用书名，如「异能末世1」-> { fileStem: '异能末世', volume: 1 } */
function inferFromFilename(file) {
  const stem = basename(file, extname(file)).trim();
  const m = stem.match(/^(.*?)[\s_-]*(\d+)?$/);
  const fileStem = (m?.[1] || stem).trim();
  const volume = m?.[2] ? Number(m[2]) : null;
  return { fileStem, volume };
}

/**
 * 书名取文件内第一行可识别文字（第一个非空行）。
 * 去掉为了居中排版而加的 Tab、半角/全角空格。
 * 若第一个非空行本身就是章节标题，说明这本书没有书名行。
 */
function inferNameFromText(text) {
  for (const line of text.split(/\r?\n/)) {
    const t = line.replace(/^\uFEFF/, '').trim();
    if (!t) continue;
    if (CHAPTER_RE.test(t) || EXTRA_RE.test(t)) return null;
    return t;
  }
  return null;
}

/**
 * 解析正文。
 *
 * 判定规则：
 *  1. 行首锚定，标题必须独占一行（唯一硬条件）
 *  2. 编号一律先转成阿拉伯数字再比较、再存储（章节内数字可以是汉字）
 *  3. 行尾是「。」的行不当作标题（真实章名几乎不会以句号结尾，正文提及则常带句号）
 *  4. 编号不连续**不拒绝**：照常保存成章节，把序号基准重置为该章编号，
 *     同时写入 warnings 供人工复核
 * 被判定为非标题的候选行不会丢失，仍留在正文里。
 */
function parse(text) {
  const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/);

  const chapters = [];
  const warnings = [];
  const frontMatter = [];
  let buffer = [];
  let expectedNumber = null;  // 期望的下一个编号；被排除的号码会顺延消耗
  let started = false;
  let current = null;

  const flush = () => {
    if (!current) return;
    const body = buffer.join('\n').replace(/^[\s\n]+|[\s\n]+$/g, '');
    current.body = body;
    current.chars = body.replace(/\s/g, '').length;
    chapters.push(current);
    buffer = [];
  };

  lines.forEach((line, i) => {
    const chapterMatch = line.match(CHAPTER_RE);

    if (chapterMatch) {
      const raw = chapterMatch[1];
      const number = cnToInt(raw);          // 汉字数字统一转阿拉伯数字
      const expected = expectedNumber;
      const consecutive = expected === null || number === expected;
      const endsWithPeriod = /。\s*$/.test(line);

      if (number > 0 && !endsWithPeriod) {
        flush();
        started = true;

        // 编号不连续：不拒绝，记录后把基准重置为当前编号
        if (!consecutive) {
          warnings.push({
            kind: 'number-gap',
            line: i + 1,
            expected,
            actual: number,
            text: line.trim().slice(0, 60),
          });
        }
        expectedNumber = number + 1;

        current = {
          index: chapters.length + 1,
          number,                            // 阿拉伯数字
          numberRaw: raw,                    // 原文写法，保留备查
          kind: 'chapter',
          label: `第${raw}章`,
          title: cleanTitle(chapterMatch[2]),
        };
        if (!consecutive) current.numberGap = { expected, actual: number };
        return;
      }

      // 该编号已被排除；若它正好是期望值，就把期望顺延，避免后续误报断档
      if (expectedNumber !== null && number === expectedNumber) expectedNumber = number + 1;

      warnings.push({
        kind: endsWithPeriod ? 'period-ending' : 'zero-number',
        line: i + 1,
        expected,
        actual: number,
        candidateTitle: cleanTitle(chapterMatch[2]),
        text: line.trim().slice(0, 60),
      });
    }

    const extraMatch = line.match(EXTRA_RE);
    if (extraMatch && !chapterMatch) {
      flush();
      started = true;
      const label = extraMatch[1];
      const raw = extraMatch[2] || '';
      current = {
        index: chapters.length + 1,
        number: raw ? cnToInt(raw) : null,
        numberRaw: raw,
        kind: 'extra',
        label: raw ? `${label}${raw}` : label,
        title: cleanTitle(extraMatch[3]),
      };
      return;
    }

    if (started) buffer.push(line);
    else frontMatter.push(line);
  });

  flush();

  return { frontMatter: frontMatter.join('\n').trim(), chapters, warnings };
}

async function main() {
  const { input, out } = parseArgs(process.argv);
  if (!input) {
    console.error('用法: node scripts/parse-novel.mjs <文件路径> [--out 输出路径]');
    process.exit(1);
  }

  const absIn = resolve(input);
  const text = await readFile(absIn, 'utf8');
  const { fileStem, volume } = inferFromFilename(absIn);
  const nameFromText = inferNameFromText(text);
  const name = nameFromText || fileStem;
  const { frontMatter, chapters, warnings } = parse(text);

  const totalChars = chapters.reduce((s, c) => s + c.chars, 0);
  const payload = {
    novel: {
      name,
      nameSource: nameFromText ? 'text' : 'filename',
      nameFromFile: fileStem,
      volume,
      sourceFile: basename(absIn),
      totalChapters: chapters.length,
      totalChars,
      warningsCount: warnings.length,
      frontMatter,
    },
    warnings,
    chapters,
  };

  // 输出文件名用文件名主干，避免书名变动导致产物路径漂移
  const outPath = resolve(out || join('data', `${fileStem}${volume ? `-${volume}` : ''}.json`));
  await mkdir(dirname(outPath), { recursive: true });
  await writeFile(outPath, JSON.stringify(payload, null, 2), 'utf8');

  const empty = chapters.filter((c) => c.chars === 0);
  const first = chapters[0];
  const last = chapters[chapters.length - 1];

  console.log(`书名        ${name}${volume ? `（第 ${volume} 卷）` : ''}${nameFromText ? '' : '  [取自文件名]'}`);
  console.log(`章节总数    ${chapters.length}`);
  console.log(`正文总字数  ${totalChars.toLocaleString()}`);
  console.log(`首章        ${first?.label} ${first?.title}`);
  console.log(`末章        ${last?.label} ${last?.title}`);
  console.log(`空正文章节  ${empty.length}`);
  if (empty.length) {
    console.log(`  示例: ${empty.slice(0, 5).map((c) => `${c.label} ${c.title}`).join(' / ')}`);
  }
  const gaps = chapters.filter((c) => c.numberGap);
  const periodRejected = warnings.filter((w) => w.kind === 'period-ending');
  const zeroRejected = warnings.filter((w) => w.kind === 'zero-number');

  console.log(`编号断档章节 ${gaps.length}`);
  for (const c of gaps.slice(0, 5)) {
    console.log(`  ${c.label} 期望 ${c.numberGap.expected}，实际 ${c.numberGap.actual}（已按新编号继续）`);
  }

  console.log(`被句号挡下   ${periodRejected.length}`);
  for (const w of periodRejected.slice(0, 5)) {
    console.log(`  行${w.line} 编号${w.actual}「${w.candidateTitle}」: ${w.text}`);
  }
  if (periodRejected.length > 5) console.log(`  …… 其余 ${periodRejected.length - 5} 条见 JSON 的 warnings`);

  if (zeroRejected.length) {
    console.log(`编号为零挡下 ${zeroRejected.length}`);
    for (const w of zeroRejected.slice(0, 5)) {
      console.log(`  行${w.line}: ${w.text}`);
    }
  }
  console.log(`输出文件    ${outPath}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
