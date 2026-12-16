import { connection } from 'next/server';
import {
  countVisibleMessages,
  getMessagesBefore,
  getRecentMessages,
} from '@/server/chat';

type MessageView = {
  id: number;
  role: 'user' | 'assistant';
  content: string;
  thinking?: string;
  thinkingMs?: number;
  failed: boolean;
};

function toView(message: {
  id: number;
  role: 'user' | 'assistant';
  content: string;
  thinking: string | null;
  thinkingMs: number | null;
  status: string;
}): MessageView {
  return {
    id: message.id,
    role: message.role,
    content: message.content,
    thinking: message.thinking ?? undefined,
    thinkingMs: message.thinkingMs ?? undefined,
    failed: message.status === 'error',
  };
}

export async function GET(request: Request) {
  await connection();
  const url = new URL(request.url);
  const sessionId = url.searchParams.get('sessionId')?.trim() ?? '';
  const beforeRaw = url.searchParams.get('before');
  const limit = Number(url.searchParams.get('limit') ?? 30);

  if (!sessionId) {
    return Response.json({ error: '缺少 sessionId' }, { status: 400 });
  }
  if (!Number.isInteger(limit) || limit < 1 || limit > 50) {
    return Response.json({ error: 'limit 需在 1–50 之间' }, { status: 400 });
  }

  const beforeId = beforeRaw === null ? null : Number(beforeRaw);
  if (beforeId !== null && (!Number.isInteger(beforeId) || beforeId < 1)) {
    return Response.json({ error: 'before 无效' }, { status: 400 });
  }

  const messages =
    beforeId === null
      ? await getRecentMessages(sessionId, limit)
      : await getMessagesBefore(sessionId, beforeId, limit);

  const hasMore =
    messages.length > 0 &&
    (await countVisibleMessages(
      sessionId,
      messages[messages.length - 1].id,
    )) > 0;

  return Response.json({
    messages: messages.map(toView),
    hasMore,
  });
}
