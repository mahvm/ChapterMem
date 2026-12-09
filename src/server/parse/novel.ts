import { cnToInt } from './cn-number.ts';

const NUM = '[0-9一二三四五六七八九十百千零两]';

// 标题必须独占一行：行首锚定 + 行尾锚定
const CHAPTER_RE = new RegExp(`^第\\s*(${NUM}+)\\s*章\\s*(.*)$`);
// 番外 / 序章 / 楔子 / 尾声，没有「章」字。
// 编号只认紧贴的阿拉伯数字（番外2），带空格的「番外 四圣兽」中「四」属于章名。
const EXTRA_RE = /^(番外|序章|楔子|尾声)([0-9]*)\s*(.*)$/;

export type ChapterKind = 'chapter' | 'extra';

export interface Chapter {
  index: number;
  number: number | null;
  numberRaw: string;
  kind: ChapterKind;
  label: string;
  title: string;
  body: string;
  chars: number;
  numberGap?: { expected: number | null; actual: number };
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
  nameSource: 'text' | 'filename';
  nameFromFile: string;
  volume: number | null;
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

/** 从文件名推断卷号与备用书名，如「异能末世1」-> { fileStem: '异能末世', volume: 1 } */
export function inferFromFilename(fileName: string): {
  fileStem: string;
  volume: number | null;
} {
  const stem = fileName.replace(/\.[^.]+$/, '').trim();
  const m = stem.match(/^(.*?)[\s_-]*(\d+)?$/);
  const fileStem = (m?.[1] || stem).trim() || stem;
  const volume = m?.[2] ? Number(m[2]) : null;
  return { fileStem, volume };
}

/**
 * 书名取文件内第一行可识别文字（第一个非空行）。
 * 去掉为了居中排版而加的 Tab、半角/全角空格。
 * 若第一个非空行本身就是章节标题，说明这本书没有书名行。
 */
function inferNameFromText(text: string): string | null {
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
 *  2. 编号一律先转成阿拉伯数字再比较、再存储
 *  3. 行尾是「。」的行不当作标题（正文提及通常带句号）
 *  4. 编号不连续不拒绝：照常保存，并写入 warnings 供人工复核
 */
export function parseNovelText(text: string, sourceFileName: string): NovelData {
  const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/);

  const chapters: Chapter[] = [];
  const warnings: Warning[] = [];
  const frontMatter: string[] = [];
  let buffer: string[] = [];
  let expectedNumber: number | null = null;
  let started = false;
  let current: Chapter | null = null;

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
          numberRaw: raw,
          kind: 'chapter',
          label: `第${raw}章`,
          title: cleanTitle(chapterMatch[2]),
          body: '',
          chars: 0,
        };
        if (!consecutive) chapter.numberGap = { expected, actual: number };
        current = chapter;
        return;
      }

      // 该编号已被排除；若它正好是期望值，就把期望顺延，避免后续误报断档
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
        body: '',
        chars: 0,
      };
      return;
    }

    if (started) buffer.push(line);
    else frontMatter.push(line);
  });

  flush();

  const { fileStem, volume } = inferFromFilename(sourceFileName);
  const nameFromText = inferNameFromText(text);
  const totalChars = chapters.reduce((sum, c) => sum + c.chars, 0);

  return {
    novel: {
      name: nameFromText || fileStem,
      nameSource: nameFromText ? 'text' : 'filename',
      nameFromFile: fileStem,
      volume,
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
