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
 * 判定标题的三道关：
 *  1. 行首锚定，标题必须独占一行
 *  2. 编号必须与上一章严格连续（lastNumber + 1），挡住正文里「第三章」「第560章」这类提及
 *  3. 行尾不能是句号，真实章名极少以「。」结尾
 * 不满足的候选行记入 suspicious，供人工复核，正文照常保留。
 */
function parse(text) {
  const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/);

  const chapters = [];
  const suspicious = [];
  const frontMatter = [];
  let buffer = [];
  let lastNumber = 0;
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
      const number = cnToInt(raw);
      const expected = lastNumber + 1;
      const consecutive = lastNumber === 0 || number === expected;
      const endsWithPeriod = /。\s*$/.test(line);

      if (consecutive && number > 0 && !endsWithPeriod) {
        flush();
        started = true;
        lastNumber = number;
        current = {
          index: chapters.length + 1,
          number,
          numberRaw: raw,
          kind: 'chapter',
          label: `第${raw}章`,
          title: cleanTitle(chapterMatch[2]),
        };
        return;
      }

      suspicious.push({
        line: i + 1,
        number,
        expected: lastNumber === 0 ? '(首章)' : expected,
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

  return { frontMatter: frontMatter.join('\n').trim(), chapters, suspicious };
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
  const { frontMatter, chapters, suspicious } = parse(text);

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
      suspiciousCount: suspicious.length,
      frontMatter,
    },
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
  console.log(`疑似正文误判 ${suspicious.length}`);
  for (const s of suspicious.slice(0, 5)) {
    console.log(`  行${s.line} 编号${s.number}(应为${s.expected}): ${s.text}`);
  }
  console.log(`输出文件    ${outPath}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
