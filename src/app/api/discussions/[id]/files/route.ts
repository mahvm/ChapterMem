import {
  getAgent,
  getDiscussion,
  readAgentFileContent,
  updateAgent,
} from '@/server/discussions';
import {
  deleteAgentFile,
  listAgentFiles,
  saveAgentFile,
} from '@/server/discussions';

export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const url = new URL(request.url);
  const agentId = url.searchParams.get('agentId') ?? '';
  const fileId = url.searchParams.get('fileId') ?? '';

  if (!(await getDiscussion(id))) {
    return Response.json({ error: '讨论不存在' }, { status: 404 });
  }

  if (fileId) {
    const files = await listAgentFiles(agentId);
    const file = files.find((item) => item.id === fileId);
    if (!file) return Response.json({ error: '资料不存在' }, { status: 404 });

    const content = await readAgentFileContent(agentId, fileId);
    return new Response(content, {
      headers: {
        'Content-Type': 'text/plain; charset=utf-8',
        'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(file.name)}`,
      },
    });
  }

  return Response.json(await listAgentFiles(agentId));
}

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  if (!(await getDiscussion(id))) {
    return Response.json({ error: '讨论不存在' }, { status: 404 });
  }

  try {
    const formData = await request.formData();
    const agentId = String(formData.get('agentId') ?? '').trim();
    const file = formData.get('file');
    if (!agentId) return Response.json({ error: '缺少智能体编号' }, { status: 400 });
    if (!(file instanceof File)) return Response.json({ error: '没有收到文件' }, { status: 400 });

    const saved = await saveAgentFile({
      agentId,
      name: file.name || '未命名文件.txt',
      bytes: new Uint8Array(await file.arrayBuffer()),
    });
    return Response.json(saved);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return Response.json({ error: message }, { status: 400 });
  }
}

export async function DELETE(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const url = new URL(request.url);
  const agentId = url.searchParams.get('agentId') ?? '';
  const fileId = url.searchParams.get('fileId') ?? '';
  if (!agentId || !fileId) return Response.json({ error: '缺少参数' }, { status: 400 });

  const agent = await getAgent(agentId);
  if (!agent) return Response.json({ error: '智能体不存在' }, { status: 404 });

  await updateAgent(agentId, {
    ...agent,
    pinnedMaterials: agent.pinnedMaterials.filter((item) => item.fileId !== fileId),
  });
  await deleteAgentFile(agentId, fileId);
  return Response.json({ ok: true });
}
