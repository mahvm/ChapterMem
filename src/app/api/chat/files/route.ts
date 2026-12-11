import { getSession } from '@/server/chat';
import {
  deleteChatFile,
  listChatFiles,
  saveChatFile,
} from '@/server/chat-files';

export async function GET(request: Request) {
  const sessionId = new URL(request.url).searchParams.get('sessionId') ?? '';
  if (!sessionId) return Response.json({ error: '缺少 sessionId' }, { status: 400 });
  if (!(await getSession(sessionId))) {
    return Response.json({ error: '会话不存在' }, { status: 404 });
  }
  return Response.json(await listChatFiles(sessionId));
}

export async function POST(request: Request) {
  try {
    const formData = await request.formData();
    const sessionId = String(formData.get('sessionId') ?? '').trim();
    const file = formData.get('file');

    if (!sessionId) return Response.json({ error: '缺少 sessionId' }, { status: 400 });
    if (!(await getSession(sessionId))) {
      return Response.json({ error: '会话不存在' }, { status: 404 });
    }
    if (!(file instanceof File)) {
      return Response.json({ error: '没有收到文件' }, { status: 400 });
    }

    const bytes = new Uint8Array(await file.arrayBuffer());
    const saved = await saveChatFile({
      sessionId,
      name: file.name || '未命名文件.txt',
      bytes,
    });

    return Response.json(saved);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return Response.json({ error: message }, { status: 400 });
  }
}

export async function DELETE(request: Request) {
  const url = new URL(request.url);
  const sessionId = url.searchParams.get('sessionId') ?? '';
  const id = url.searchParams.get('id') ?? '';

  if (!sessionId || !id) {
    return Response.json({ error: '缺少参数' }, { status: 400 });
  }

  await deleteChatFile(sessionId, id);
  return Response.json({ ok: true });
}
