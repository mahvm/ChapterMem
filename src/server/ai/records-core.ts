import { randomBytes } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { nowIso } from '../db.ts';
import type { AiCallRecordInput } from './records.ts';

export function ensureAiCallRecordsTable(db: DatabaseSync): void {
  db.exec(`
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

  const columns = db.prepare('PRAGMA table_info(ai_call_records)').all() as { name: string }[];
  if (!columns.some((column) => column.name === 'agent_id')) {
    db.exec('ALTER TABLE ai_call_records ADD COLUMN agent_id TEXT');
  }
  if (!columns.some((column) => column.name === 'agent_name')) {
    db.exec(
      "ALTER TABLE ai_call_records ADD COLUMN agent_name TEXT NOT NULL DEFAULT '未指定智能体'",
    );
  }
  db.exec(
    'CREATE INDEX IF NOT EXISTS idx_ai_calls_agent ON ai_call_records (agent_id, created_at DESC)',
  );
}

function preview(text: string | undefined): string | null {
  return text ? text.slice(0, 2000) : null;
}

export function insertAiCallRecord(db: DatabaseSync, input: AiCallRecordInput): void {
  ensureAiCallRecordsTable(db);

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
