import { randomBytes } from 'node:crypto';
import { getDb, nowIso } from './db.ts';
import { writeSql, writeSqlBatch } from './db-writer.ts';
import { ensureChatTables } from './chat.ts';
import { uploadProviderFile } from './ai/client.ts';
import type { AiSettings } from './ai/settings.ts';

export interface ChatFile {
  id: string;
  sessionId: string;
  name: string;
  chars: number;
  size: number;
  /** 普通客户端模式下上传到服务商 Files API 得到的文件编号 */
  remoteId: string | null;
  createdAt: string;
}

export interface ChatFileChunk {
  fileId: string;
  seq: number;
  content: string;
  chars: number;
}

const MAX_FILE_BYTES = 30 * 1024 * 1024;

/** 优先按 UTF-8 解码，失败则退回 GBK */
export function decodeTextFile(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    try {
      return new TextDecoder('gbk').decode(bytes);
    } catch {
      return new TextDecoder('utf-8').decode(bytes);
    }
  }
}

function toFile(r: Record<string, unknown>): ChatFile {
  return {
    id: String(r.id),
    sessionId: String(r.session_id),
    name: String(r.name),
    chars: Number(r.chars),
    size: Number(r.size),
    remoteId: r.remote_id === null || r.remote_id === undefined ? null : String(r.remote_id),
    createdAt: String(r.created_at),
  };
}

export async function saveChatFile(input: {
  sessionId: string;
  name: string;
  bytes: Uint8Array;
}): Promise<ChatFile> {
  ensureChatTables();
  if (input.bytes.byteLength > MAX_FILE_BYTES) {
    throw new Error('文件超过 30 MB 上限');
  }

  const text = decodeTextFile(input.bytes.buffer.slice(
    input.bytes.byteOffset,
    input.bytes.byteOffset + input.bytes.byteLength,
  ) as ArrayBuffer);

  if (!text.trim()) throw new Error('文件内容为空');

  const id = randomBytes(8).toString('hex');
  const now = nowIso();

  await writeSqlBatch({
    transaction: true,
    statements: [
      {
        sql: `INSERT INTO chat_files
                (id, session_id, name, chars, size, content, remote_id, created_at)
              VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        params: [
          id,
          input.sessionId,
          input.name,
          text.length,
          input.bytes.byteLength,
          text,
          null,
          now,
        ],
      },
      {
        sql: 'UPDATE chat_sessions SET updated_at = ? WHERE id = ?',
        params: [now, input.sessionId],
      },
    ],
  });

  return {
    id,
    sessionId: input.sessionId,
    name: input.name,
    chars: text.length,
    size: input.bytes.byteLength,
    remoteId: null,
    createdAt: now,
  };
}

export async function listChatFiles(sessionId: string): Promise<ChatFile[]> {
  ensureChatTables();
  const rows = getDb()
    .prepare(
      `SELECT id, session_id, name, chars, size, remote_id, created_at
         FROM chat_files
        WHERE session_id = ?
        ORDER BY created_at DESC`,
    )
    .all(sessionId) as Record<string, unknown>[];
  return rows.map(toFile);
}

export async function getChatFiles(sessionId: string, ids: string[]): Promise<ChatFile[]> {
  if (ids.length === 0) return [];
  ensureChatTables();
  const placeholders = ids.map(() => '?').join(',');
  const rows = getDb()
    .prepare(
      `SELECT id, session_id, name, chars, size, remote_id, created_at
         FROM chat_files
        WHERE session_id = ? AND id IN (${placeholders})`,
    )
    .all(sessionId, ...ids) as Record<string, unknown>[];
  return rows.map(toFile);
}

export async function deleteChatFile(sessionId: string, id: string): Promise<void> {
  ensureChatTables();
  await writeSql(
    'DELETE FROM chat_files WHERE session_id = ? AND id = ?',
    [sessionId, id],
  );
}

/** 读取所选附件的全文，用于「整本直塞」实验；不做切块和检索 */
export async function getFullChatFiles(
  sessionId: string,
  ids: string[],
): Promise<{ file: ChatFile; content: string }[]> {
  if (ids.length === 0) return [];
  ensureChatTables();

  const placeholders = ids.map(() => '?').join(',');
  const rows = getDb()
    .prepare(
      `SELECT id, session_id, name, chars, size, content, created_at
         FROM chat_files
        WHERE session_id = ? AND id IN (${placeholders})`,
    )
    .all(sessionId, ...ids) as Record<string, unknown>[];

  return rows.map((row) => ({
    file: toFile(row),
    content: String(row.content ?? ''),
  }));
}

/** 普通客户端模式：确保所选文件已上传到服务商，返回服务商文件编号 */
export async function ensureProviderFileIds(
  sessionId: string,
  ids: string[],
  settings: AiSettings,
): Promise<string[]> {
  if (ids.length === 0) return [];

  ensureChatTables();
  const db = getDb();
  const result: string[] = [];

  for (const id of ids) {
    const row = db
      .prepare(
        `SELECT id, name, content, remote_id
           FROM chat_files
          WHERE session_id = ? AND id = ?`,
      )
      .get(sessionId, id) as
      | { id: string; name: string; content: string | null; remote_id: string | null }
      | undefined;

    if (!row) continue;

    if (row.remote_id) {
      result.push(row.remote_id);
      continue;
    }

    const uploaded = await uploadProviderFile({
      settings,
      filename: row.name,
      content: String(row.content ?? ''),
    });

    await writeSql('UPDATE chat_files SET remote_id = ? WHERE id = ?', [uploaded.id, id]);
    result.push(uploaded.id);
  }

  return result;
}

/**
 * 按问题检索文件内容片段。
 * 保留该函数备用，但当前聊天上下文默认不再使用。
 */
export async function retrieveFileExcerpts(input: {
  sessionId: string;
  fileIds: string[];
  question: string;
  maxChars: number;
}): Promise<{ file: ChatFile; chunks: ChatFileChunk[] }[]> {
  const files = await getChatFiles(input.sessionId, input.fileIds);
  if (files.length === 0) return [];

  const db = getDb();
  const keywords = Array.from(
    new Set(
      (input.question.match(/[\u4e00-\u9fff]{2,4}|[A-Za-z0-9_]{2,}/g) ?? []).map((s) =>
        s.toLowerCase(),
      ),
    ),
  );

  const result: { file: ChatFile; chunks: ChatFileChunk[] }[] = [];

  for (const file of files) {
    const all = db
      .prepare('SELECT file_id, seq, content, chars FROM chat_file_chunks WHERE file_id = ? ORDER BY seq')
      .all(file.id) as unknown as ChatFileChunk[];

    const scored = all.map((chunk) => {
      const lower = chunk.content.toLowerCase();
      let score = 0;
      for (const word of keywords) {
        if (lower.includes(word)) score += word.length >= 4 ? 4 : 2;
      }
      return { chunk, score };
    });

    let chosen: ChatFileChunk[];
    if (keywords.length > 0 && scored.some((item) => item.score > 0)) {
      chosen = scored
        .filter((item) => item.score > 0)
        .sort((a, b) => b.score - a.score)
        .slice(0, 3)
        .map((item) => item.chunk);
    } else {
      const picks = new Set([0, Math.floor(all.length / 2), Math.max(0, all.length - 1)]);
      chosen = [...picks]
        .sort((a, b) => a - b)
        .map((i) => all[i])
        .filter(Boolean);
    }

    let used = 0;
    const withinBudget: ChatFileChunk[] = [];
    for (const chunk of chosen) {
      if (used + chunk.content.length > input.maxChars) break;
      withinBudget.push(chunk);
      used += chunk.content.length;
    }

    if (withinBudget.length > 0) result.push({ file, chunks: withinBudget });
  }

  return result;
}
