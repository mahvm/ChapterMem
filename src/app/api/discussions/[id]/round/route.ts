import { runDiscussionRound } from '@/server/discussion-engine';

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

  try {
    await runDiscussionRound(id, content, targetAgentIds);
    return Response.json({ ok: true });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return Response.json({ error: message }, { status: 400 });
  }
}
