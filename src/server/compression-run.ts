import { getChapter } from './books.ts';
import { saveCompression } from './compression.ts';
import { completeChat } from './ai/client.ts';
import { buildCompressionPrompt, compressionLimit } from './ai/prompts.ts';
import { getAiSettings } from './ai/settings.ts';

export type CompressionState = {
  error?: string;
  ok?: boolean;
  content?: string;
  chars?: number;
  /** 本次的 40% 上限 */
  limit?: number;
  /** 重试后仍超过上限 */
  overLimit?: boolean;
} | null;

const countChars = (text: string) => text.replace(/\s/g, '').length;

/** 按句子切分，保留标点 */
function splitSentences(text: string): string[] {
  return text
    .split(/(?<=[。！？!?…；;])/)
    .map((s) => s.trim())
    .filter(Boolean);
}

/**
 * 兜底压缩：模型不守字数上限时，按句子挑到上限以内。
 * 优先级：对话原话 > 章末钩子 > 原文顺序中的其他句子。
 * 结果保证不超过上限，但连贯性不如模型改写。
 */
export function fitToLimit(text: string, maxChars: number): string {
  if (countChars(text) <= maxChars) return text;

  const paragraphs = text.split(/\n+/).filter((p) => p.trim());
  const sentences = paragraphs.flatMap((p) => splitSentences(p));
  if (sentences.length === 0) return text.slice(0, maxChars);

  const isDialogue = (s: string) => /[“"「]/.test(s);

  const picked = new Set<number>();

  // 1) 章末钩子必留
  picked.add(sentences.length - 1);

  // 2) 对话原话优先
  sentences.forEach((s, i) => {
    if (isDialogue(s)) picked.add(i);
  });

  const used = () =>
    [...picked].reduce((sum, i) => sum + countChars(sentences[i]), 0);

  // 3) 对话已超限时，从最长的对话开始砍（保留最短的几句）
  if (used() > maxChars) {
    const dialogueIdx = [...picked]
      .filter((i) => i !== sentences.length - 1)
      .sort((a, b) => countChars(sentences[b]) - countChars(sentences[a]));
    for (const i of dialogueIdx) {
      if (used() <= maxChars) break;
      picked.delete(i);
    }
  }

  // 4) 还有余量就按原顺序补叙述句
  for (let i = 0; i < sentences.length && used() < maxChars; i += 1) {
    if (picked.has(i)) continue;
    if (used() + countChars(sentences[i]) > maxChars) continue;
    picked.add(i);
  }

  return [...picked]
    .sort((a, b) => a - b)
    .map((i) => sentences[i])
    .join('');
}

/**
 * 执行一次章节浓缩：生成 → 超限则带反馈重压一次 → 落库。
 * 不含页面刷新，可脱离请求上下文调用（便于脚本验证）。
 */
export async function runCompression(
  bookId: string,
  idx: number,
): Promise<CompressionState> {
  const chapter = await getChapter(bookId, idx);
  if (!chapter) return { error: '章节不存在' };
  if (!chapter.body.trim()) return { error: '本章没有正文，无法压缩' };

  const settings = await getAiSettings();
  const originalChars = chapter.chars || chapter.body.length;
  const maxChars = compressionLimit(originalChars);

  console.log(
    `[compress] book=${bookId} idx=${idx} model=${settings.model} ` +
      `thinking=${settings.taskThinking ? 'on' : 'off'} 原文=${originalChars} 上限=${maxChars}`,
  );

  const prompt = buildCompressionPrompt({
    id: chapter.number ?? idx,
    title: chapter.title || '',
    text: chapter.body,
    maxChars,
  });

  const maxTokens = Math.min(32768, Math.ceil(maxChars * 2) + 512);
  const disableThinking = !settings.taskThinking;

  try {
    let content = (
      await completeChat({
        settings,
        messages: [{ role: 'user', content: prompt }],
        maxTokens,
        disableThinking,
      })
    ).trim();

    if (!content) return { error: '模型返回为空，请重试' };

    // 模型对字数上限不敏感：超限就带着实际字数再压，最多 3 轮，保留最短的一版
    let chars = countChars(content);
    const MAX_PASSES = 2;

    for (let pass = 2; pass <= MAX_PASSES && chars > maxChars; pass += 1) {
      const retry = await completeChat({
        settings,
        messages: [
          { role: 'user', content: prompt },
          { role: 'assistant', content },
          {
            role: 'user',
            content:
              `这次输出 ${chars} 字，仍然超过上限 ${maxChars} 字（第 ${pass - 1} 次尝试）。` +
              `请继续删减到 ${maxChars} 字以内：先删过场交代与重复描写，再合并同类场景，` +
              `但对话原话、关键画面、章末钩子必须保留。只返回重写后的正文。`,
          },
        ],
        maxTokens,
        disableThinking,
      });

      const retried = retry.trim();
      const next = retried ? countChars(retried) : chars;
      // 没有进步就停止，避免白跑
      if (!retried || next >= chars) break;

      content = retried;
      chars = next;
    }

    // 模型仍压不下来时，用句子级挑选强制压到上限以内
    if (chars > maxChars) {
      const fitted = fitToLimit(content, maxChars);
      const fittedChars = countChars(fitted);
      if (fittedChars < chars) {
        content = fitted;
        chars = fittedChars;
      }
    }

    await saveCompression({ bookId, idx, content, originalChars });

    console.log(
      `[compress] 完成 idx=${idx} ${chars} 字 / ${originalChars} 字 = ` +
        `${((chars / originalChars) * 100).toFixed(1)}%${chars > maxChars ? '（仍超限）' : ''}`,
    );

    return { ok: true, content, chars, limit: maxChars, overLimit: chars > maxChars };
  } catch (err) {
    return { error: err instanceof Error ? err.message : String(err) };
  }
}
