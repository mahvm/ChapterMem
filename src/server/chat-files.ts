import { randomBytes } from 'node:crypto';
import { getDb, nowIso } from './db.ts';
import { ensureChatTables } from './chat.ts';

export interface ChatFile {
  id: string;
  sessionId: string;
  name: string;
  chars: number;
  size: number;
  createdAt: string;
}

export interface ChatFileChunk {
  fileId: string;
  seq: number;
  content: string;
  chars: number;
}

const CHUNK_CHARS = 2400;
const CHUNK_OVERLAP = 300;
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
    createdAt: String(r.created_at),
  };
}

/** 按段落切成带重叠的片段，便于按问题检索 */
function splitChunks(text: string): string[] {
  const normalized = text.replace(/\r\n/g, '\n');
  const chunks: string[] = [];
  let cursor = 0;

  while (cursor < normalized.length) {
    let end = Math.min(cursor + CHUNK_CHARS, normalized.length);
    if (end < normalized.length) {
      const tail = normalized.slice(cursor, end);
      const breakAt = Math.max(tail.lastIndexOf('\n'), tail.lastIndexOf('。'), tail.lastIndexOf('！'), tail.lastIndexOf('？'));
      if (breakAt > CHUNK_CHARS * 0.6) end = cursor + breakAt + 1;
    }

    const chunk = normalized.slice(cursor, end).trim();
    if (chunk) chunks.push(chunk);
    if (end >= normalized.length) break;
    cursor = Math.max(cursor + 1, end - CHUNK_OVERLAP);
  }

  return chunks;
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

  const chunks = splitChunks(text);
  if (chunks.length === 0) throw new Error('文件没有可读取的文本');

  const db = getDb();
  const id = randomBytes(8).toString('hex');
  const now = nowIso();

  const insertFile = db.prepare(
    `INSERT INTO chat_files (id, session_id, name, chars, size, created_at)
     VALUES (?, ?, ?, ?, ?, ?)`,
  );
  const insertChunk = db.prepare(
    `INSERT INTO chat_file_chunks (file_id, seq, content, chars) VALUES (?, ?, ?, ?)`,
  );

  db.exec('BEGIN IMMEDIATE');
  try {
    insertFile.run(id, input.sessionId, input.name, text.length, input.bytes.byteLength, now);
    chunks.forEach((chunk, seq) => {
      insertChunk.run(id, seq, chunk, chunk.replace(/\s/g, '').length);
    });
    db.prepare('UPDATE chat_sessions SET updated_at = ? WHERE id = ?').run(now, input.sessionId);
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }

  return {
    id,
    sessionId: input.sessionId,
    name: input.name,
    chars: text.length,
    size: input.bytes.byteLength,
    createdAt: now,
  };
}

export async function listChatFiles(sessionId: string): Promise<ChatFile[]> {
  ensureChatTables();
  const rows = getDb()
    .prepare('SELECT * FROM chat_files WHERE session_id = ? ORDER BY created_at DESC')
    .all(sessionId) as Record<string, unknown>[];
  return rows.map(toFile);
}

export async function getChatFiles(sessionId: string, ids: string[]): Promise<ChatFile[]> {
  if (ids.length === 0) return [];
  ensureChatTables();
  const placeholders = ids.map(() => '?').join(',');
  const rows = getDb()
    .prepare(
      `SELECT * FROM chat_files
        WHERE session_id = ? AND id IN (${placeholders})`,
    )
    .all(sessionId, ...ids) as Record<string, unknown>[];
  return rows.map(toFile);
}

export async function deleteChatFile(sessionId: string, id: string): Promise<void> {
  ensureChatTables();
  getDb()
    .prepare('DELETE FROM chat_files WHERE session_id = ? AND id = ?')
    .run(sessionId, id);
}

/**
 * 按问题检索文件内容片段。
 * 没有明显关键词时，均匀取开头、中间和结尾，便于「总结全书」这类问题。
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
