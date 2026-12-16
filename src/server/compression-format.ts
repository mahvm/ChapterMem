/**
 * 把浓缩正文格式化成网文常见的排版：一句一段。
 *
 * - 已有的空行仍视为段落边界
 * - `。！？!?；;` 与 `…/……` 视为句末
 * - 句末后面的闭合引号、括号并入当前句
 * - 不处理模型措辞，也不删除任何正文内容
 * - 幂等：已格式化文本再次格式化结果不变
 */

const CLOSERS = new Set(['”', '’', '』', '」', '》', '】', '〉', '）', ')', '"', "'"]);

function isSentenceEnd(char: string): boolean {
  return char === '…' || /[。！？!?；;]/.test(char);
}

function takeClosingMarks(text: string, index: number): { text: string; next: number } {
  let result = '';
  let cursor = index;

  while (cursor < text.length) {
    const char = text[cursor];

    if (CLOSERS.has(char)) {
      result += char;
      cursor += 1;
      continue;
    }

    if (/\s/.test(char)) {
      let lookahead = cursor;
      while (lookahead < text.length && /\s/.test(text[lookahead])) lookahead += 1;
      if (lookahead < text.length && CLOSERS.has(text[lookahead])) {
        cursor = lookahead;
        continue;
      }
    }

    break;
  }

  return { text: result, next: cursor };
}

export function formatCompressionText(input: string): string {
  const normalized = input.replace(/\r\n?/g, '\n').trim();
  if (!normalized) return '';

  const paragraphs: string[] = [];

  for (const line of normalized.split(/\n+/)) {
    const paragraph = line.trim();
    if (!paragraph) continue;

    let sentence = '';
    let index = 0;

    while (index < paragraph.length) {
      const char = paragraph[index];

      if (char === '…') {
        sentence += char;
        index += 1;
        while (index < paragraph.length && paragraph[index] === '…') {
          sentence += paragraph[index];
          index += 1;
        }
        const closing = takeClosingMarks(paragraph, index);
        sentence += closing.text;
        index = closing.next;

        if (sentence.trim()) paragraphs.push(sentence.trim());
        sentence = '';
        continue;
      }

      sentence += char;
      index += 1;

      if (isSentenceEnd(char)) {
        const closing = takeClosingMarks(paragraph, index);
        sentence += closing.text;
        index = closing.next;

        if (sentence.trim()) paragraphs.push(sentence.trim());
        sentence = '';
      }
    }

    if (sentence.trim()) paragraphs.push(sentence.trim());
  }

  return paragraphs.join('\n\n');
}
