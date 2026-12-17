import { getChapter } from './books.ts';
import { resolveChapterCompressErrors } from './job-errors.ts';
import { saveCompression } from './compression.ts';
import { formatCompressionText } from './compression-format.ts';
import { completeChat } from './ai/client.ts';
import { buildCompressionPrompt } from './ai/prompts.ts';
import { agentSettings, buildAgentPrompt, getAgent } from './discussions.ts';
import type { AiSettings } from './ai/settings.ts';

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
  agentId?: string;
  agentName?: string;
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
  options: { agentId: string; maxCorrections?: number },
): Promise<CompressionState> {
  const chapter = await getChapter(bookId, idx);
  if (!chapter) return { error: '章节不存在' };
  if (!chapter.body.trim()) return { error: '本章没有正文，无法压缩' };

  const agent = await getAgent(options.agentId);
  if (!agent) return { error: '压缩智能体不存在' };

  const settings: AiSettings = agentSettings(agent);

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
    text: chapter.body,
    maxChars,
    minChars,
  });

  const disableThinking = !settings.taskThinking;
  const agentTurn = { role: 'system' as const, content: buildAgentPrompt(agent) };

  try {
    let content = (
      await completeChat({
        settings,
        messages: [agentTurn, { role: 'user', content: prompt }],
        disableThinking,
        context: {
          scene: 'compression',
          agentId: agent.id,
          agentName: agent.name,
          bookId,
          chapterId: idx,
        },
      })
    ).trim();

    if (!content) return { error: '模型返回为空，请重试' };

    // 模型对字数上限不敏感：超限就带着「超了多少、还要删多少」再压。
    // maxCorrections=0 时只做一次生成，用于排除修正耗时、测纯模型耗时。
    let chars = countChars(content);
    const maxCorrections = Math.max(0, Math.min(3, Math.floor(options.maxCorrections ?? 3)));

    for (let round = 1; round <= maxCorrections && chars > maxChars; round += 1) {
      const over = chars - maxChars;

      console.log(
        `[compress] 第${round}轮修正：当前 ${chars} 字，超出 ${over} 字（上限 ${maxChars}）`,
      );

      const retry = await completeChat({
        settings,
        messages: [
          agentTurn,
          { role: 'user', content: prompt },
          { role: 'assistant', content },
          {
            role: 'user',
            content:
              `你这次输出 ${chars} 字，超过上限 ${maxChars} 字，超出 ${over} 字。` +
              `请再删掉至少 ${over} 字，把总字数压到 ${maxChars} 字以内` +
              `（不少于 ${minChars} 字）。` +
              `优先删重复对话回合、同义反复的短句和过场交代；` +
              `保留关键画面、人物声口、关键信息与章末钩子。只返回重写后的正文。`,
          },
        ],
        disableThinking,
        context: {
          scene: 'compression',
          agentId: agent.id,
          agentName: agent.name,
          bookId,
          chapterId: idx,
        },
      });

      const retried = retry.trim();
      if (!retried) break;

      const next = countChars(retried);
      // 没有变短就停止，避免连续白跑
      if (next >= chars) {
        console.log(`[compress] 第${round}轮无改善（${next} 字），停止修正`);
        break;
      }

      content = retried;
      chars = next;
    }

    // 压不下来就如实保存，超限的事实由页面标注，不做机械裁剪
    content = formatCompressionText(content);
    await saveCompression({
      bookId,
      idx,
      content,
      originalChars,
      ratioMax,
      ratioMin,
      model: settings.model,
      thinking: settings.taskThinking,
      agentId: agent.id,
      agentName: agent.name,
    });

    await resolveChapterCompressErrors(bookId, idx);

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
      agentId: agent.id,
      agentName: agent.name,
    };
  } catch (err) {
    return { error: err instanceof Error ? err.message : String(err) };
  }
}
