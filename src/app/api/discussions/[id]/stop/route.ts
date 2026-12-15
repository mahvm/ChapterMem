import { stopDiscussionAgent } from '@/server/discussion-engine';

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const url = new URL(request.url);
  const agentId = url.searchParams.get('agentId') ?? '';

  if (!agentId) {
    return Response.json({ error: '缺少智能体编号' }, { status: 400 });
  }

  const stopped = await stopDiscussionAgent(id, agentId);
  return Response.json({ ok: true, stopped });
}
