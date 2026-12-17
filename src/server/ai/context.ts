import {
  getMessages,
  updateSummary,
  type ChatMessage,
  type ChatSession,
} from '../chat.ts';
import { completeChat, type ChatTurn } from './client.ts';
import type { AiSettings } from './settings.ts';
import { getFullChatFiles } from '../chat-files.ts';

export const SYSTEM_PROMPT =
  '你是一个中文助手。回答要直接、准确，必要时分点说明；不确定的地方要明说，不要编造。';

const SUMMARY_PROMPT =
  '你是对话压缩器。把给定的较早对话压缩成一段不超过 300 字的中文摘要，' +
  '保留：用户的目标与偏好、已经确认的事实与结论、尚未解决的问题。' +
  '不要添加原文没有的信息，不要输出除摘要以外的内容。';

/** 粗估 token：CJK 按 1 字 1 token，其他字符按 4 字符 1 token */
export function estimateTokens(text: string): number {
  let cjk = 0;
  let other = 0;
  for (const ch of text) {
    if (/[\u3400-\u9fff\uf900-\ufaff\u3040-\u30ff]/.test(ch)) cjk += 1;
    else other += 1;
  }
  return cjk + Math.ceil(other / 4);
}

function isUsable(m: ChatMessage): boolean {
  if (m.status !== 'done' && m.status !== 'stopped') return false;
  return m.content.trim() !== '';
}

function toTurn(m: ChatMessage): ChatTurn {
  return { role: m.role, content: m.content };
}

/**
 * 组装发给模型的消息。
 * 超过预算时把较早的对话压缩成摘要（滚动摘要），只保留最近的若干轮原文。
 */
export async function buildContext(
  session: ChatSession,
  settings: AiSettings,
  options: { question?: string; fileIds?: string[] } = {},
): Promise<ChatTurn[]> {
  const all = await getMessages(session.id);

  let summary = session.summary;
  let upto = session.summaryUpto;

  // 预算按设置页配置使用，默认 24000；1M 上下文可填 1000000。
  // 这里只做防御性上限，不再把对话压缩固定钳死在 12000。
  const budget = Math.max(2000, Math.min(settings.contextBudget, 2_000_000));

  // 对话历史仍按预算压缩；附件走「整本直塞」，不做切块和检索。
  // 这里故意不截断——本功能就是为了测试超长上下文会发生什么。
  const keepBudget = Math.floor(budget * 0.45);
  const compressThreshold = Math.floor(budget * 0.75);

  let fileContext = '';
  if (options.fileIds?.length) {
    const attached = await getFullChatFiles(session.id, options.fileIds);

    if (attached.length > 0) {
      const estimated = attached.reduce(
        (sum, item) => sum + estimateTokens(item.content),
        0,
      );

      console.log(
        `[chat-files] 全文直塞 session=${session.id} ` +
          `文件=${attached.length} 字符=${attached.reduce((s, i) => s + i.content.length, 0)} ` +
          `估算Token=${estimated} 模型=${settings.model}`,
      );

      fileContext =
        '以下是用户上传文件的完整内容，请把它作为资料阅读并回答后面的问题。\n' +
        '文件内容可能超过模型上下文上限；若确实无法完整读取，请明确说明，不要编造未读到的内容。\n\n' +
        attached
          .map(({ file, content }) => `【完整文件：${file.name}】\n${content}`)
          .join('\n\n');
    }
  }

  let pending = all.filter((m) => m.id > upto).filter(isUsable);

  const tokensOf = (list: ChatMessage[]) =>
    list.reduce((sum, m) => sum + estimateTokens(m.content) + 4, 0);

  if (tokensOf(pending) > compressThreshold && pending.length > 2) {
    // 从后往前保留，找到切点（不切断一问一答）
    let keep = 0;
    let cut = pending.length;
    for (let i = pending.length - 1; i >= 0; i -= 1) {
      keep += estimateTokens(pending[i].content) + 4;
      if (keep > keepBudget) {
        cut = i + 1;
        break;
      }
      cut = i;
    }

    // 切点必须落在 assistant 之后，保证压缩块是完整的轮次
    while (cut > 0 && pending[cut - 1]?.role === 'user') cut -= 1;

    const toCompress = pending.slice(0, cut);
    if (toCompress.length > 0) {
      const body = toCompress
        .map((m) => `${m.role === 'user' ? '用户' : '助手'}：${m.content}`)
        .join('\n');

      try {
        const merged = await completeChat({
          settings,
          messages: [
            { role: 'system', content: SUMMARY_PROMPT },
            {
              role: 'user',
              content: summary
                ? `【已有摘要】\n${summary}\n\n【需要合并的对话】\n${body}`
                : `【需要合并的对话】\n${body}`,
            },
          ],
          context: { scene: 'summary', agentId: 'system-summary', agentName: '系统摘要' },
        });

        if (merged.trim()) {
          summary = merged.trim();
          upto = toCompress[toCompress.length - 1].id;
          await updateSummary(session.id, summary, upto);
        }
      } catch {
        // 摘要失败不影响本轮对话，退化为直接截断
        upto = toCompress[toCompress.length - 1].id;
      }
    }
  }

  pending = all.filter((m) => m.id > upto).filter(isUsable);

  const turns: ChatTurn[] = [{ role: 'system', content: SYSTEM_PROMPT }];
  if (summary) {
    turns.push({ role: 'system', content: `更早对话的摘要：\n${summary}` });
  }
  if (fileContext) {
    turns.push({ role: 'system', content: fileContext });
  }
  turns.push(...pending.map(toTurn));

  return turns;
}
