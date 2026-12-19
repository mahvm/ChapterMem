import { appendMessage, getSession, renameSession } from '@/server/chat';
import { buildContext } from '@/server/ai/context';
import { streamChat, streamChatWithFiles } from '@/server/ai/client';
import { agentSettings, getAgent } from '@/server/discussions';
import { ensureProviderFileIds } from '@/server/chat-files';

type Body = {
  sessionId?: string;
  content?: string;
  thinking?: boolean;
  fileIds?: string[];
  /** client = 普通客户端文件引用；full = 全文直塞 */
  fileMode?: 'client' | 'full';
};

export async function POST(request: Request) {
  let body: Body;
  try {
    body = await request.json();
  } catch {
    return new Response('Invalid JSON', { status: 400 });
  }

  const sessionId = String(body.sessionId ?? '').trim();
  const content = String(body.content ?? '').trim();

  if (!sessionId || !content) {
    return new Response('sessionId 和 content 必填', { status: 400 });
  }

  const session = await getSession(sessionId);
  if (!session) return new Response('会话不存在', { status: 404 });

  if (!session.agentId) {
    return new Response('请先为该对话选择一个智能体', { status: 400 });
  }

  const agent = await getAgent(session.agentId);
  if (!agent) {
    return new Response('该对话绑定的智能体不存在，请重新选择', { status: 400 });
  }

  const settings = agentSettings(agent);

  await appendMessage({ sessionId, role: 'user', content, status: 'done' });

  // 首条消息用作会话标题
  if (!session.title) {
    const title = content.replace(/\s+/g, ' ').slice(0, 24);
    await renameSession(sessionId, title);
  }

  const fileIds = Array.isArray(body.fileIds)
    ? body.fileIds.map((id) => String(id)).filter(Boolean).slice(0, 8)
    : [];

  const fileMode = body.fileMode === 'client' ? 'client' : 'full';
  let providerFileIds: string[] = [];

  const messages =
    fileMode === 'full'
      ? await buildContext(session, settings, { question: content, fileIds })
      : await (async () => {
          providerFileIds = await ensureProviderFileIds(sessionId, fileIds, settings);
          return buildContext(session, settings, { question: content, fileIds: [] });
        })();

  const encoder = new TextEncoder();

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const send = (payload: unknown) => {
        try {
          controller.enqueue(encoder.encode(`data: ${JSON.stringify(payload)}\n\n`));
        } catch {
          // 客户端已断开
        }
      };

      let text = '';
      let thinking = '';
      let firstReasoningAt = 0;
      let firstContentAt = 0;
      let status: 'done' | 'stopped' | 'error' = 'done';
      let error: string | null = null;

      try {
        const onReasoning = (piece: string) => {
          if (!firstReasoningAt) firstReasoningAt = Date.now();
          thinking += piece;
          send({ type: 'reasoning', text: piece });
        };
        const onDelta = (piece: string) => {
          if (!firstContentAt) firstContentAt = Date.now();
          text += piece;
          send({ type: 'delta', text: piece });
        };

        const result =
          fileMode === 'client' && providerFileIds.length > 0
            ? await streamChatWithFiles({
                settings,
                messages,
                fileIds: providerFileIds,
                signal: request.signal,
                disableThinking: body.thinking === false,
                onReasoning,
                onDelta,
                context: { scene: 'chat', agentId: agent.id, agentName: agent.name },
              })
            : await streamChat({
                settings,
                messages,
                signal: request.signal,
                disableThinking: body.thinking === false,
                onReasoning,
                onDelta,
                context: { scene: 'chat', agentId: agent.id, agentName: agent.name },
              });
        thinking = result.reasoning || thinking;
        text = result.text || text;
        send({ type: 'usage', usage: result.usage });

        if (result.truncated || result.incomplete) {
          // 截断（达到长度上限）或上游流意外中断，都记日志便于排查
          console.warn(
            `[chat] ${result.truncated ? '输出被截断' : '上游流中断'} session=${sessionId} ` +
              `model=${settings.model} 思考=${thinking.length}字 正文=${text.length}字 ` +
              `usage=${JSON.stringify(result.usage)}`,
          );
          if (result.truncated) send({ type: 'truncated' });
        }
      } catch (err) {
        if (request.signal.aborted) {
          status = 'stopped';
        } else {
          status = 'error';
          error = err instanceof Error ? err.message : String(err);
          send({ type: 'error', message: error });
        }
      } finally {
        if (text.trim() || thinking.trim() || status === 'error') {
          const thinkingMs =
            thinking.trim() && firstReasoningAt
              ? Math.max(0, (firstContentAt || Date.now()) - firstReasoningAt)
              : undefined;

          const id = await appendMessage({
            sessionId,
            role: 'assistant',
            content: text,
            thinking: thinking.trim() ? thinking : undefined,
            thinkingMs,
            status,
          });
          send({ type: 'done', messageId: id, status });
        }
        try {
          controller.close();
        } catch {
          // 已关闭
        }
      }
    },
  });

  return new Response(stream, {
    headers: {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
    },
  });
}

export async function GET() {
  return Response.json({ ok: true });
}
