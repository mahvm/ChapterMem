import { deleteAgentPrivateFile, getAgent } from '@/server/discussions';

export async function DELETE(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const url = new URL(request.url);
  const fileId = url.searchParams.get('fileId') ?? '';

  if (!fileId) {
    return Response.json({ error: '缺少资料编号' }, { status: 400 });
  }

  if (!(await getAgent(id))) {
    return Response.json({ error: '智能体不存在' }, { status: 404 });
  }

  await deleteAgentPrivateFile(id, fileId);
  return Response.json({ ok: true });
}
