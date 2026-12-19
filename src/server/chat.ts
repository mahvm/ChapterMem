import { randomBytes } from 'node:crypto';
import { getDb, nowIso } from './db.ts';
import {
  writeSql,
  writeSqlBatch,
  writeSqlInsert,
} from './db-writer.ts';

export type MessageRole = 'user' | 'assistant';
export type MessageStatus = 'streaming' | 'done' | 'stopped' | 'error';

export interface ChatSession {
  id: string;
  title: string;
  /** 当前对话显式绑定的智能体；为空时不能问答 */
  agentId: string | null;
  /** 更早对话的压缩摘要 */
  summary: string | null;
  /** 摘要已覆盖到的消息 id（含） */
  summaryUpto: number;
  createdAt: string;
  updatedAt: string;
}

export interface ChatMessage {
  id: number;
  sessionId: string;
  role: MessageRole;
  content: string;
  /** 思考过程（模型可见的推理内容），可能为空 */
  thinking: string | null;
  /** 思考耗时（毫秒），用于显示「已思考（用时 N 秒）」 */
  thinkingMs: number | null;
  status: MessageStatus;
  error: string | null;
  createdAt: string;
}

let ensured = false;

export function ensureChatTables(): void {
  if (ensured) return;
  getDb().exec(`
    CREATE TABLE IF NOT EXISTS chat_sessions (
      id           TEXT PRIMARY KEY,
      title        TEXT NOT NULL DEFAULT '',
      agent_id     TEXT,
      summary      TEXT,
      summary_upto INTEGER NOT NULL DEFAULT 0,
      created_at   TEXT NOT NULL,
      updated_at   TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS chat_messages (
      id         INTEGER PRIMARY KEY AUTOINCREMENT,
      session_id TEXT NOT NULL REFERENCES chat_sessions(id) ON DELETE CASCADE,
      role       TEXT NOT NULL CHECK (role IN ('user', 'assistant')),
      content    TEXT NOT NULL DEFAULT '',
      thinking   TEXT,
      thinking_ms INTEGER,
      status     TEXT NOT NULL DEFAULT 'done'
                 CHECK (status IN ('streaming', 'done', 'stopped', 'error')),
      error      TEXT,
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_chat_messages_session
      ON chat_messages (session_id, id);

    CREATE TABLE IF NOT EXISTS chat_files (
      id         TEXT PRIMARY KEY,
      session_id TEXT NOT NULL REFERENCES chat_sessions(id) ON DELETE CASCADE,
      name       TEXT NOT NULL,
      chars      INTEGER NOT NULL DEFAULT 0,
      size       INTEGER NOT NULL DEFAULT 0,
      content    TEXT,
      remote_id  TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS chat_file_chunks (
      id      INTEGER PRIMARY KEY AUTOINCREMENT,
      file_id TEXT NOT NULL REFERENCES chat_files(id) ON DELETE CASCADE,
      seq     INTEGER NOT NULL,
      content TEXT NOT NULL,
      chars   INTEGER NOT NULL DEFAULT 0,
      UNIQUE (file_id, seq)
    );

    CREATE INDEX IF NOT EXISTS idx_chat_files_session
      ON chat_files (session_id, created_at);
    CREATE INDEX IF NOT EXISTS idx_chat_file_chunks_file
      ON chat_file_chunks (file_id, seq);
  `);

  const sessionColumns = getDb()
    .prepare('PRAGMA table_info(chat_sessions)')
    .all() as { name: string }[];
  if (!sessionColumns.some((c) => c.name === 'agent_id')) {
    getDb().exec('ALTER TABLE chat_sessions ADD COLUMN agent_id TEXT');
  }

  // 老库补列：思考过程随消息一起保存，刷新后仍可展开查看
  const columns = getDb()
    .prepare('PRAGMA table_info(chat_messages)')
    .all() as { name: string }[];
  if (!columns.some((c) => c.name === 'thinking')) {
    getDb().exec('ALTER TABLE chat_messages ADD COLUMN thinking TEXT');
  }
  if (!columns.some((c) => c.name === 'thinking_ms')) {
    getDb().exec('ALTER TABLE chat_messages ADD COLUMN thinking_ms INTEGER');
  }

  const fileColumns = getDb()
    .prepare('PRAGMA table_info(chat_files)')
    .all() as { name: string }[];
  if (!fileColumns.some((c) => c.name === 'content')) {
    getDb().exec('ALTER TABLE chat_files ADD COLUMN content TEXT');
  }
  if (!fileColumns.some((c) => c.name === 'remote_id')) {
    getDb().exec('ALTER TABLE chat_files ADD COLUMN remote_id TEXT');
  }

  ensured = true;
}

function toSession(r: Record<string, unknown>): ChatSession {
  return {
    id: String(r.id),
    title: String(r.title),
    agentId: r.agent_id === null || r.agent_id === undefined ? null : String(r.agent_id),
    summary: r.summary === null ? null : String(r.summary),
    summaryUpto: Number(r.summary_upto),
    createdAt: String(r.created_at),
    updatedAt: String(r.updated_at),
  };
}

function toMessage(r: Record<string, unknown>): ChatMessage {
  return {
    id: Number(r.id),
    sessionId: String(r.session_id),
    role: String(r.role) as MessageRole,
    content: String(r.content),
    thinking: r.thinking === null || r.thinking === undefined ? null : String(r.thinking),
    thinkingMs: r.thinking_ms === null || r.thinking_ms === undefined ? null : Number(r.thinking_ms),
    status: String(r.status) as MessageStatus,
    error: r.error === null ? null : String(r.error),
    createdAt: String(r.created_at),
  };
}

export async function listSessions(): Promise<ChatSession[]> {
  ensureChatTables();
  const rows = getDb()
    .prepare('SELECT * FROM chat_sessions ORDER BY updated_at DESC')
    .all() as Record<string, unknown>[];
  return rows.map(toSession);
}

export async function getSession(id: string): Promise<ChatSession | null> {
  ensureChatTables();
  const row = getDb().prepare('SELECT * FROM chat_sessions WHERE id = ?').get(id) as
    | Record<string, unknown>
    | undefined;
  return row ? toSession(row) : null;
}

export async function createSession(
  agentId: string,
  title = '',
): Promise<ChatSession> {
  ensureChatTables();
  const id = randomBytes(8).toString('hex');
  const now = nowIso();
  await writeSql(
    'INSERT INTO chat_sessions (id, title, agent_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?)',
    [id, title, agentId, now, now],
  );
  return {
    id,
    title,
    agentId,
    summary: null,
    summaryUpto: 0,
    createdAt: now,
    updatedAt: now,
  };
}

export async function setSessionAgent(id: string, agentId: string): Promise<void> {
  ensureChatTables();
  await writeSql(
    'UPDATE chat_sessions SET agent_id = ?, updated_at = ? WHERE id = ?',
    [agentId, nowIso(), id],
  );
}

export async function getMessages(sessionId: string): Promise<ChatMessage[]> {
  ensureChatTables();
  const rows = getDb()
    .prepare('SELECT * FROM chat_messages WHERE session_id = ? ORDER BY id ASC')
    .all(sessionId) as Record<string, unknown>[];
  return rows.map(toMessage);
}

const VISIBLE_MESSAGE_SQL = `(content <> '' OR COALESCE(thinking, '') <> '')`;

export async function countVisibleMessages(
  sessionId: string,
  beforeId?: number,
): Promise<number> {
  ensureChatTables();
  const row = getDb()
    .prepare(
      `SELECT COUNT(*) AS count
         FROM chat_messages
        WHERE session_id = ? AND ${VISIBLE_MESSAGE_SQL}
          ${beforeId ? 'AND id < ?' : ''}`,
    )
    .get(...(beforeId ? [sessionId, beforeId] : [sessionId])) as { count: number };
  return Number(row.count);
}

/** 首屏只取最近若干条，避免把整个会话塞进 RSC payload。 */
export async function getRecentMessages(
  sessionId: string,
  limit = 30,
): Promise<ChatMessage[]> {
  ensureChatTables();
  const safeLimit = Math.max(1, Math.min(50, Math.floor(limit)));
  const rows = getDb()
    .prepare(
      `SELECT * FROM (
         SELECT * FROM chat_messages
          WHERE session_id = ? AND ${VISIBLE_MESSAGE_SQL}
          ORDER BY id DESC LIMIT ?
       ) ORDER BY id ASC`,
    )
    .all(sessionId, safeLimit) as Record<string, unknown>[];
  return rows.map(toMessage);
}

/** 按 id 游标向前翻页，加载更早消息。 */
export async function getMessagesBefore(
  sessionId: string,
  beforeId: number,
  limit = 30,
): Promise<ChatMessage[]> {
  ensureChatTables();
  const safeLimit = Math.max(1, Math.min(50, Math.floor(limit)));
  const rows = getDb()
    .prepare(
      `SELECT * FROM (
         SELECT * FROM chat_messages
          WHERE session_id = ? AND id < ? AND ${VISIBLE_MESSAGE_SQL}
          ORDER BY id DESC LIMIT ?
       ) ORDER BY id ASC`,
    )
    .all(sessionId, beforeId, safeLimit) as Record<string, unknown>[];
  return rows.map(toMessage);
}

export async function appendMessage(input: {
  sessionId: string;
  role: MessageRole;
  content: string;
  thinking?: string;
  thinkingMs?: number;
  status?: MessageStatus;
}): Promise<number> {
  ensureChatTables();
  const now = nowIso();
  const id = await writeSqlBatch({
    transaction: true,
    returnLastInsertRowid: true,
    statements: [
      {
        sql: `INSERT INTO chat_messages (session_id, role, content, thinking, thinking_ms, status, created_at)
              VALUES (?, ?, ?, ?, ?, ?, ?)`,
        params: [
          input.sessionId,
          input.role,
          input.content,
          input.thinking ?? null,
          input.thinkingMs ?? null,
          input.status ?? 'done',
          now,
        ],
      },
      {
        sql: 'UPDATE chat_sessions SET updated_at = ? WHERE id = ?',
        params: [now, input.sessionId],
      },
    ],
  });

  return id;
}

export async function updateMessage(
  id: number,
  content: string,
  status: MessageStatus,
  error: string | null = null,
  thinking: string | null = null,
): Promise<void> {
  ensureChatTables();
  await writeSql(
    'UPDATE chat_messages SET content = ?, thinking = ?, status = ?, error = ? WHERE id = ?',
    [content, thinking, status, error, id],
  );
}

export async function deleteSession(id: string): Promise<void> {
  ensureChatTables();
  await writeSqlBatch({
    transaction: true,
    statements: [
      { sql: 'DELETE FROM chat_messages WHERE session_id = ?', params: [id] },
      { sql: 'DELETE FROM chat_sessions WHERE id = ?', params: [id] },
    ],
  });
}

export async function renameSession(id: string, title: string): Promise<void> {
  ensureChatTables();
  await writeSql(
    'UPDATE chat_sessions SET title = ?, updated_at = ? WHERE id = ?',
    [title, nowIso(), id],
  );
}

export async function updateSummary(
  id: string,
  summary: string,
  uptoMessageId: number,
): Promise<void> {
  ensureChatTables();
  await writeSql(
    'UPDATE chat_sessions SET summary = ?, summary_upto = ? WHERE id = ?',
    [summary, uptoMessageId, id],
  );
}
