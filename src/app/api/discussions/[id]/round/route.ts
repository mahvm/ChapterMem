import { runDiscussionRoundStream } from '@/server/discussion-engine';

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;

  let body: { content?: string; targetAgentIds?: string[] };
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: '请求格式错误' }, { status: 400 });
  }

  const content = String(body.content ?? '').trim();
  if (!content) return Response.json({ error: '请输入本轮内容' }, { status: 400 });

  const targetAgentIds = Array.isArray(body.targetAgentIds)
    ? body.targetAgentIds.map(String).filter(Boolean)
    : [];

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

      try {
        await runDiscussionRoundStream(
          id,
          content,
          targetAgentIds,
          send,
          request.signal,
        );
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        send({ type: 'system', content: `本轮执行失败：${message}` });
        send({ type: 'done', roundNo: -1 });
      } finally {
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
