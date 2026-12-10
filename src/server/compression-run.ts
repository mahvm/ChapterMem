import { getChapter } from './books.ts';
import { saveCompression } from './compression.ts';
import { completeChat } from './ai/client.ts';
import { buildCompressionPrompt } from './ai/prompts.ts';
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
  /** 本次使用的模型与思考设置 */
  model?: string;
  thinking?: boolean;
} | null;

export const RATIO_MAX = 0.4;
export const RATIO_MIN = 0.1;

const countChars = (text: string) => text.replace(/\s/g, '').length;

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

  // 每章的上限在解析时已按对话占比算好（对话多则上限更高），直接用它
  const ratioMax = chapter.ratioMax ?? RATIO_MAX;
  const ratioMin = chapter.ratioMin ?? RATIO_MIN;

  const originalChars = chapter.chars || chapter.body.length;
  const maxChars = Math.max(1, Math.floor(originalChars * ratioMax));
  // 下限也要落成具体字数，且必须小于上限
  const minChars = Math.min(Math.floor(originalChars * ratioMin), Math.max(0, maxChars - 1));

  console.log(
    `[compress] book=${bookId} idx=${idx} model=${settings.model} ` +
      `thinking=${settings.taskThinking ? 'on' : 'off'} 原文=${originalChars} ` +
      `区间=${(ratioMin * 100).toFixed(0)}%~${(ratioMax * 100).toFixed(0)}% ` +
      `字数=${minChars}~${maxChars}`,
  );

  const prompt = buildCompressionPrompt({
    id: chapter.number ?? idx,
    title: chapter.title || '',
    text: chapter.body,
    maxChars,
    minChars,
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

    // 压不下来就如实保存，超限的事实由页面标注，不做机械裁剪
    await saveCompression({
      bookId,
      idx,
      content,
      originalChars,
      ratioMax,
      ratioMin,
      model: settings.model,
      thinking: settings.taskThinking,
    });

    console.log(
      `[compress] 完成 idx=${idx} ${chars} 字 / ${originalChars} 字 = ` +
        `${((chars / originalChars) * 100).toFixed(1)}%${chars > maxChars ? '（仍超限）' : ''}`,
    );

    return {
      ok: true,
      content,
      chars,
      limit: maxChars,
      overLimit: chars > maxChars,
      model: settings.model,
      thinking: settings.taskThinking,
    };
  } catch (err) {
    return { error: err instanceof Error ? err.message : String(err) };
  }
}
