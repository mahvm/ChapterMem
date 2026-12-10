/** 成对引号内容（含引号）；未闭合不计 */
const DIALOGUE_RE = /“[^”]*”|「[^」]*」|『[^』]*』/g;

/** 去掉所有空白后的字符数（含标点） */
export function countChars(text: string): number {
  return text.replace(/\s/g, '').length;
}

/** 对话字数：成对引号内的字符数（含引号，不含空白） */
export function countDialogueChars(text: string): number {
  let total = 0;
  for (const match of text.matchAll(DIALOGUE_RE)) {
    total += match[0].replace(/\s/g, '').length;
  }
  return total;
}
