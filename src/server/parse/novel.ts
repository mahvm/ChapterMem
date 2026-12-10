import { cnToInt } from './cn-number.ts';
import { countChars } from '../text-metrics.ts';

const NUM = '[0-9一二三四五六七八九十百千零两]';

// 标题必须独占一行：行首锚定 + 行尾锚定
const CHAPTER_RE = new RegExp(`^第\\s*(${NUM}+)\\s*章\\s*(.*)$`);
// 卷标题，如「第一卷 起源」
const VOLUME_RE = new RegExp(`^第\\s*(${NUM}+)\\s*卷\\s*(.*)$`);
// 番外 / 序章 / 楔子 / 尾声，没有「章」字。
const EXTRA_RE = /^(番外|序章|楔子|尾声)([0-9]*)\s*(.*)$/;
// 书名位置常见的占位/噪音行
const NOISE_LINE_RE = /^(正文|目录|简介|内容简介|作品简介|作品相关|声明|下载|TXT)[:：]?$/;

/** 章节类型：正文用 chapter，其余按原标题词汇存 */
export type ChapterKind = 'chapter' | '番外' | '序章' | '楔子' | '尾声';

export interface Chapter {
  index: number;
  number: number | null;
  kind: ChapterKind;
  title: string;
  body: string;
  chars: number;
  /** 所属卷序号，从 1 开始；NULL 表示未分卷 */
  volumeIdx: number | null;
  numberGap?: { expected: number | null; actual: number };
}

/** 显示用标签：正文「第12章」，番外「番外2」，序章「序章」 */
export function chapterLabel(kind: ChapterKind, number: number | null): string {
  if (kind === 'chapter') return number === null ? '未编号' : `第${number}章`;
  return number === null ? kind : `${kind}${number}`;
}

export interface Warning {
  kind: 'number-gap' | 'period-ending' | 'zero-number';
  line: number;
  expected: number | null;
  actual: number;
  candidateTitle?: string;
  text: string;
}

export interface NovelMeta {
  name: string;
  author: string | null;
  nameSource: 'text' | 'filename';
  nameFromFile: string;
  totalVolumes: number;
  /** 卷名数组，按出现顺序，如 ["第一卷 起源", "第二卷 混沌"] */
  volumes: string[];
  sourceFile: string;
  totalChapters: number;
  totalChars: number;
  warningsCount: number;
  frontMatter: string;
}

export interface NovelData {
  novel: NovelMeta;
  warnings: Warning[];
  chapters: Chapter[];
}

/** 去掉章名前的冒号、顿号、连字符等分隔符 */
function cleanTitle(s: string): string {
  return s.replace(/^[：:、·・.,，\-—_]+/, '').trim();
}

/**
 * 从文件名推断书名与作者：
 *   「《完美世界》辰东.txt」 -> 书名「完美世界」、作者「辰东」
 *   「异能末世1.txt」        -> 书名「异能末世」、作者 null
 */
export function inferFromFilename(fileName: string): {
  rawStem: string;
  titleFromFile: string;
  authorFromFile: string | null;
} {
  const stem = fileName.replace(/\.[^.]+$/, '').trim();

  const bracketed = stem.match(/^《(.+?)》\s*(.*)$/);
  if (bracketed) {
    const title = bracketed[1].trim();
    const author = bracketed[2].replace(/[（(].*?[)）]/g, '').trim();
    return {
      rawStem: stem,
      titleFromFile: title || stem,
      authorFromFile: author || null,
    };
  }

  const m = stem.match(/^(.*?)[\s_-]*(\d+)?$/);
  return {
    rawStem: stem,
    titleFromFile: (m?.[1] || stem).trim() || stem,
    authorFromFile: null,
  };
}

/**
 * 书名取文件内第一行可识别文字（第一个非空行）。
 * 去掉为了居中排版而加的 Tab、半角/全角空格。
 * 若第一个非空行本身就是章节/卷标题，说明这本书没有书名行。
 */
function inferNameFromText(text: string): string | null {
  for (const line of text.split(/\r?\n/)) {
    const t = line.replace(/^\uFEFF/, '').trim();
    if (!t) continue;

    // 纯符号的分隔线（如 -------------）不算书名
    if (!/\p{L}/u.test(t)) continue;
    // 常见的非书名占位行
    if (NOISE_LINE_RE.test(t)) continue;
    // 单字标题几乎不存在，多半是噪音
    if (t.length < 2) continue;

    if (CHAPTER_RE.test(t) || EXTRA_RE.test(t) || VOLUME_RE.test(t)) return null;
    return t;
  }
  return null;
}

/** 从正文前若干行找「作者：xxx」 */
function inferAuthorFromText(text: string): string | null {
  const head = text.split(/\r?\n/).slice(0, 40);
  for (const line of head) {
    const m = line.replace(/^\uFEFF/, '').trim().match(/^作\s*者\s*[:：]\s*(.{1,30})$/);
    if (m) return m[1].trim() || null;
  }
  return null;
}

/**
 * 解析正文。
 *
 * 章节判定：
 *  1. 行首锚定，标题必须独占一行（唯一硬条件）
 *  2. 编号一律先转成阿拉伯数字再比较、再存储
 *  3. 行尾是「。」的行不当作标题
 *  4. 编号不连续不拒绝：照常保存，并写入 warnings
 *
 * 卷判定：
 *  独占一行的「第X卷 卷名」，记录卷名，后续章节归入该卷。
 *  卷行本身不计入正文。
 */
export function parseNovelText(text: string, sourceFileName: string): NovelData {
  const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/);

  const chapters: Chapter[] = [];
  const warnings: Warning[] = [];
  const frontMatter: string[] = [];
  const volumes: string[] = [];

  let buffer: string[] = [];
  let expectedNumber: number | null = null;
  let started = false;
  let current: Chapter | null = null;

  const flush = () => {
    if (!current) return;
    const body = buffer.join('\n').replace(/^[\s\n]+|[\s\n]+$/g, '');
    current.body = body;
    current.chars = countChars(body);
    chapters.push(current);
    buffer = [];
  };

  lines.forEach((line, i) => {
    const volumeMatch = line.match(VOLUME_RE);
    if (volumeMatch && !/。\s*$/.test(line)) {
      flush();
      current = null;
      started = true;
      const raw = volumeMatch[1];
      const label = `第${raw}卷`;
      const title = cleanTitle(volumeMatch[2]);
      volumes.push(title ? `${label} ${title}` : label);
      return;
    }

    const chapterMatch = line.match(CHAPTER_RE);

    if (chapterMatch) {
      const raw = chapterMatch[1];
      const number = cnToInt(raw);
      const expected = expectedNumber;
      const consecutive = expected === null || number === expected;
      const endsWithPeriod = /。\s*$/.test(line);

      if (number > 0 && !endsWithPeriod) {
        flush();
        started = true;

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

        const chapter: Chapter = {
          index: chapters.length + 1,
          number,
          kind: 'chapter',
          title: cleanTitle(chapterMatch[2]),
          body: '',
          chars: 0,
          volumeIdx: volumes.length > 0 ? volumes.length : null,
        };
        if (!consecutive) chapter.numberGap = { expected, actual: number };
        current = chapter;
        return;
      }

      if (expectedNumber !== null && number === expectedNumber) {
        expectedNumber = number + 1;
      }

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
    // 与章节同样处理：以句号结尾的行是正文，不是番外标题
    if (extraMatch && !chapterMatch && !/。\s*$/.test(line)) {
      flush();
      started = true;
      const kind = extraMatch[1] as ChapterKind;
      const raw = extraMatch[2] || '';
      current = {
        index: chapters.length + 1,
        number: raw ? cnToInt(raw) : null,
        kind,
        title: cleanTitle(extraMatch[3]),
        body: '',
        chars: 0,
        volumeIdx: volumes.length > 0 ? volumes.length : null,
      };
      return;
    }

    if (started) buffer.push(line);
    else frontMatter.push(line);
  });

  flush();

  const { rawStem, titleFromFile, authorFromFile } = inferFromFilename(sourceFileName);
  const nameFromText = inferNameFromText(text);
  const authorFromText = inferAuthorFromText(text);
  const totalChars = chapters.reduce((sum, c) => sum + c.chars, 0);

  return {
    novel: {
      name: nameFromText || titleFromFile || rawStem,
      author: authorFromText || authorFromFile,
      nameSource: nameFromText ? 'text' : 'filename',
      nameFromFile: titleFromFile || rawStem,
      totalVolumes: volumes.length,
      volumes,
      sourceFile: sourceFileName,
      totalChapters: chapters.length,
      totalChars,
      warningsCount: warnings.length,
      frontMatter: frontMatter.join('\n').trim(),
    },
    warnings,
    chapters,
  };
}
