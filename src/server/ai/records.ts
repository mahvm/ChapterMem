import { randomBytes } from 'node:crypto';
import { getDb, nowIso } from '../db.ts';

export type AiCallStatus = 'success' | 'error' | 'cancelled';
export type AiUsageSource = 'reported' | 'unavailable';

export interface AiCallRecordInput {
  scene: string;
  agentId?: string | null;
  agentName?: string | null;
  status: AiCallStatus;
  modelCode: string;
  modelName?: string;
  inputTokens?: number;
  outputTokens?: number;
  usageSource: AiUsageSource;
  durationMs: number;
  errorMsg?: string;
  bookId?: string | null;
  chapterId?: number | null;
  inputPreview?: string;
  outputPreview?: string;
}

export interface AiCallRecord extends AiCallRecordInput {
  id: string;
  createdAt: string;
  agentName: string;
  inputTokens: number;
  outputTokens: number;
}

export interface AiAgentStat {
  agentId: string;
  agentName: string;
  total: number;
  success: number;
  failed: number;
  cancelled: number;
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  unknownUsage: number;
}

export interface AiCallStats {
  total: number;
  success: number;
  failed: number;
  cancelled: number;
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  unknownUsage: number;
}

let ensured = false;

function ensureTable(): void {
  if (ensured) return;
  getDb().exec(`
    CREATE TABLE IF NOT EXISTS ai_call_records (
      id             TEXT PRIMARY KEY,
      created_at     TEXT NOT NULL,
      scene          TEXT NOT NULL,
      agent_id       TEXT,
      agent_name     TEXT NOT NULL DEFAULT '未指定智能体',
      status         TEXT NOT NULL CHECK (status IN ('success','error','cancelled')),
      model_code     TEXT NOT NULL,
      model_name     TEXT,
      input_tokens   INTEGER NOT NULL DEFAULT 0,
      output_tokens  INTEGER NOT NULL DEFAULT 0,
      usage_source   TEXT NOT NULL CHECK (usage_source IN ('reported','unavailable')),
      duration_ms    INTEGER NOT NULL DEFAULT 0,
      error_msg      TEXT,
      book_id        TEXT,
      chapter_id     INTEGER,
      input_preview  TEXT,
      output_preview TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_ai_calls_created ON ai_call_records (created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_ai_calls_lookup ON ai_call_records (scene, status, model_code);
  `);

  const columns = getDb().prepare('PRAGMA table_info(ai_call_records)').all() as { name: string }[];
  if (!columns.some((column) => column.name === 'agent_id')) {
    getDb().exec("ALTER TABLE ai_call_records ADD COLUMN agent_id TEXT");
  }
  if (!columns.some((column) => column.name === 'agent_name')) {
    getDb().exec(
      "ALTER TABLE ai_call_records ADD COLUMN agent_name TEXT NOT NULL DEFAULT '未指定智能体'",
    );
  }

  getDb().exec(
    'CREATE INDEX IF NOT EXISTS idx_ai_calls_agent ON ai_call_records (agent_id, created_at DESC)',
  );

  ensured = true;
}

function preview(text: string | undefined): string | null {
  if (!text) return null;
  return text.slice(0, 2000);
}

export function recordAiCall(input: AiCallRecordInput): void {
  ensureTable();
  const db = getDb();
  db.prepare(
    `INSERT INTO ai_call_records
       (id, created_at, scene, agent_id, agent_name, status, model_code, model_name,
        input_tokens, output_tokens, usage_source, duration_ms,
        error_msg, book_id, chapter_id, input_preview, output_preview)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    randomBytes(8).toString('hex'),
    nowIso(),
    input.scene,
    input.agentId ?? null,
    input.agentName?.trim() || '未指定智能体',
    input.status,
    input.modelCode,
    input.modelName ?? null,
    Math.max(0, Math.floor(Number(input.inputTokens ?? 0) || 0)),
    Math.max(0, Math.floor(Number(input.outputTokens ?? 0) || 0)),
    input.usageSource,
    Math.max(0, Math.floor(Number(input.durationMs ?? 0) || 0)),
    input.errorMsg ? input.errorMsg.slice(0, 1000) : null,
    input.bookId ?? null,
    input.chapterId ?? null,
    preview(input.inputPreview),
    preview(input.outputPreview),
  );

  db.prepare(
    `DELETE FROM ai_call_records
      WHERE id NOT IN (
        SELECT id FROM ai_call_records ORDER BY created_at DESC LIMIT 1000
      )`,
  ).run();
}

function toRecord(row: Record<string, unknown>): AiCallRecord {
  return {
    id: String(row.id),
    createdAt: String(row.created_at),
    scene: String(row.scene),
    agentId: row.agent_id === null || row.agent_id === undefined ? undefined : String(row.agent_id),
    agentName:
      row.agent_name === null || row.agent_name === undefined || !String(row.agent_name)
        ? '未指定智能体'
        : String(row.agent_name),
    status: String(row.status) as AiCallStatus,
    modelCode: String(row.model_code),
    modelName: row.model_name === null ? undefined : String(row.model_name),
    inputTokens: Number(row.input_tokens),
    outputTokens: Number(row.output_tokens),
    usageSource: String(row.usage_source) as AiUsageSource,
    durationMs: Number(row.duration_ms),
    errorMsg: row.error_msg === null ? undefined : String(row.error_msg),
    bookId: row.book_id === null ? undefined : String(row.book_id),
    chapterId: row.chapter_id === null ? undefined : Number(row.chapter_id),
    inputPreview: row.input_preview === null ? undefined : String(row.input_preview),
    outputPreview: row.output_preview === null ? undefined : String(row.output_preview),
  };
}

export function listAiCalls(filters: {
  scene?: string;
  agent?: string;
  status?: string;
  model?: string;
  from?: string;
  to?: string;
  limit?: number;
}): AiCallRecord[] {
  ensureTable();
  const clauses: string[] = [];
  const values: (string | number)[] = [];

  if (filters.scene && filters.scene !== 'all') {
    clauses.push('scene = ?');
    values.push(filters.scene);
  }
  if (filters.agent && filters.agent !== 'all') {
    clauses.push(
      `(agent_id = ? OR (agent_id IS NULL AND agent_name = ?))`,
    );
    values.push(filters.agent, filters.agent);
  }
  if (filters.status && filters.status !== 'all') {
    clauses.push('status = ?');
    values.push(filters.status);
  }
  if (filters.model && filters.model !== 'all') {
    clauses.push('model_code = ?');
    values.push(filters.model);
  }
  if (filters.from) {
    clauses.push('substr(created_at, 1, 10) >= ?');
    values.push(filters.from);
  }
  if (filters.to) {
    clauses.push('substr(created_at, 1, 10) <= ?');
    values.push(filters.to);
  }

  const limit = Math.max(1, Math.min(100, Math.floor(filters.limit ?? 50)));
  values.push(limit);

  const rows = getDb()
    .prepare(
      `SELECT * FROM ai_call_records
        ${clauses.length ? `WHERE ${clauses.join(' AND ')}` : ''}
        ORDER BY created_at DESC LIMIT ?`,
    )
    .all(...values) as Record<string, unknown>[];
  return rows.map(toRecord);
}

export function getAiCallStats(
  filters: Omit<Parameters<typeof listAiCalls>[0], 'limit'> = {},
): AiCallStats {
  const records = listAiCalls({ ...filters, limit: 1000 });
  const stats: AiCallStats = {
    total: records.length,
    success: 0,
    failed: 0,
    cancelled: 0,
    inputTokens: 0,
    outputTokens: 0,
    totalTokens: 0,
    unknownUsage: 0,
  };

  for (const record of records) {
    if (record.status === 'success') stats.success += 1;
    else if (record.status === 'error') stats.failed += 1;
    else stats.cancelled += 1;

    if (record.usageSource === 'unavailable') {
      stats.unknownUsage += 1;
      continue;
    }
    stats.inputTokens += record.inputTokens;
    stats.outputTokens += record.outputTokens;
    stats.totalTokens += record.inputTokens + record.outputTokens;
  }

  return stats;
}

export function listAiCallScenes(): string[] {
  ensureTable();
  const rows = getDb()
    .prepare('SELECT DISTINCT scene FROM ai_call_records ORDER BY scene ASC')
    .all() as { scene: string }[];
  return rows.map((row) => row.scene);
}

export function listAiCallAgents(): { id: string; name: string }[] {
  ensureTable();
  const rows = getDb()
    .prepare(
      `SELECT DISTINCT
         COALESCE(agent_id, '') AS id,
         MAX(agent_name) AS name
         FROM ai_call_records
        GROUP BY COALESCE(agent_id, '')
        ORDER BY name ASC`,
    )
    .all() as { id: string; name: string }[];
  return rows.map((row) => ({ id: String(row.id), name: String(row.name) }));
}

export function getAiCallAgentStats(
  filters: Omit<Parameters<typeof listAiCalls>[0], 'limit'> = {},
): AiAgentStat[] {
  const records = listAiCalls({ ...filters, limit: 1000 });
  const map = new Map<string, AiAgentStat>();

  for (const record of records) {
    const key = record.agentId || record.agentName || '未指定智能体';
    const stat = map.get(key) ?? {
      agentId: record.agentId ?? '',
      agentName: record.agentName,
      total: 0,
      success: 0,
      failed: 0,
      cancelled: 0,
      inputTokens: 0,
      outputTokens: 0,
      totalTokens: 0,
      unknownUsage: 0,
    };

    stat.total += 1;
    if (record.status === 'success') stat.success += 1;
    else if (record.status === 'error') stat.failed += 1;
    else stat.cancelled += 1;

    if (record.usageSource === 'unavailable') stat.unknownUsage += 1;
    else {
      stat.inputTokens += record.inputTokens;
      stat.outputTokens += record.outputTokens;
      stat.totalTokens += record.inputTokens + record.outputTokens;
    }

    map.set(key, stat);
  }

  return [...map.values()].sort((a, b) => b.totalTokens - a.totalTokens || b.total - a.total);
}

export function listAiCallModels(): { code: string; name: string }[] {
  ensureTable();
  const rows = getDb()
    .prepare(
      `SELECT DISTINCT model_code, COALESCE(model_name, model_code) AS model_name
         FROM ai_call_records ORDER BY model_code ASC`,
    )
    .all() as { model_code: string; model_name: string }[];
  return rows.map((row) => ({ code: row.model_code, name: row.model_name }));
}
