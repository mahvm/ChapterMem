import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { agentDirectory } from './agent-files.ts';

const DB_FILE = 'runtime.sqlite';
const dbCache = new Map<string, DatabaseSync>();

function nowIso(): string {
  return new Date().toISOString();
}

function json(value: unknown, fallback = '{}'): string {
  if (value === undefined || value === null) return fallback;
  try {
    return JSON.stringify(value);
  } catch {
    return fallback;
  }
}

export function agentPrivateDbPath(agentId: string): string {
  return path.join(agentDirectory(agentId), DB_FILE);
}

export function getAgentPrivateDb(agentId: string): DatabaseSync {
  const existing = dbCache.get(agentId);
  if (existing) return existing;

  const dir = agentDirectory(agentId);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const db = new DatabaseSync(path.join(dir, DB_FILE));
  db.exec('PRAGMA journal_mode = WAL');
  db.exec('PRAGMA busy_timeout = 5000');
  db.exec(`
    CREATE TABLE IF NOT EXISTS agent_runs (
      run_id          TEXT PRIMARY KEY,
      agent_id        TEXT NOT NULL,
      process_id      TEXT,
      thread_id       TEXT,
      session_id      TEXT,
      round_id        TEXT,
      status          TEXT NOT NULL DEFAULT 'running',
      stop_reason     TEXT,
      final_reason    TEXT,
      started_at      TEXT NOT NULL,
      ended_at        TEXT,
      error_code      TEXT,
      error_msg       TEXT,
      metadata_json   TEXT NOT NULL DEFAULT '{}'
    );

    CREATE TABLE IF NOT EXISTS agent_run_events (
      id              INTEGER PRIMARY KEY AUTOINCREMENT,
      run_id          TEXT NOT NULL,
      turn_id         TEXT,
      seq             INTEGER NOT NULL,
      kind            TEXT NOT NULL,
      payload_json    TEXT NOT NULL DEFAULT '{}',
      created_at      TEXT NOT NULL,
      UNIQUE (run_id, seq)
    );

    CREATE TABLE IF NOT EXISTS agent_model_calls (
      call_id              TEXT PRIMARY KEY,
      run_id               TEXT NOT NULL,
      turn_id              TEXT,
      phase                TEXT NOT NULL,
      input_id             TEXT,
      output_id            TEXT,
      request_id           TEXT,
      model                TEXT,
      base_url             TEXT,
      started_at           TEXT,
      ended_at             TEXT,
      duration_ms          INTEGER NOT NULL DEFAULT 0,
      input_tokens         INTEGER NOT NULL DEFAULT 0,
      output_tokens        INTEGER NOT NULL DEFAULT 0,
      usage_source         TEXT,
      stop_reason          TEXT,
      truncated            INTEGER NOT NULL DEFAULT 0,
      incomplete           INTEGER NOT NULL DEFAULT 0,
      error_msg            TEXT,
      settings_snapshot_json TEXT NOT NULL DEFAULT '{}'
    );

    CREATE TABLE IF NOT EXISTS agent_tool_calls (
      id               INTEGER PRIMARY KEY AUTOINCREMENT,
      tool_call_id     TEXT NOT NULL UNIQUE,
      tool_call_no     TEXT,
      run_id           TEXT,
      turn_id          TEXT,
      model_call_id    TEXT,
      session_id       TEXT,
      round_id         TEXT,
      round_no         INTEGER NOT NULL DEFAULT 0,
      agent_id         TEXT,
      agent_name       TEXT,
      process_id       TEXT,
      thread_id        TEXT,
      tool_name        TEXT NOT NULL,
      source           TEXT,
      owner            TEXT,
      tool_id          TEXT,
      capability       TEXT,
      args_json        TEXT NOT NULL DEFAULT '{}',
      result_text      TEXT NOT NULL DEFAULT '',
      status           TEXT NOT NULL DEFAULT 'ok',
      ok               INTEGER NOT NULL DEFAULT 1,
      code             TEXT,
      evidence_json    TEXT NOT NULL DEFAULT '[]',
      details_json     TEXT NOT NULL DEFAULT '{}',
      started_at       TEXT,
      ended_at         TEXT,
      duration_ms      INTEGER NOT NULL DEFAULT 0,
      terminate_vote   INTEGER NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS agent_tool_events (
      id               INTEGER PRIMARY KEY AUTOINCREMENT,
      tool_call_id     TEXT NOT NULL,
      run_id           TEXT,
      seq              INTEGER NOT NULL,
      phase            TEXT NOT NULL,
      summary          TEXT NOT NULL DEFAULT '',
      result_excerpt   TEXT NOT NULL DEFAULT '',
      status           TEXT NOT NULL DEFAULT 'ok',
      ok               INTEGER NOT NULL DEFAULT 1,
      details_json     TEXT NOT NULL DEFAULT '{}',
      created_at       TEXT NOT NULL,
      UNIQUE (tool_call_id, seq)
    );

    CREATE TABLE IF NOT EXISTS agent_message_reasoning (
      message_id       INTEGER PRIMARY KEY,
      session_id       TEXT,
      round_id         TEXT,
      agent_id         TEXT NOT NULL,
      reasoning        TEXT NOT NULL DEFAULT '',
      created_at       TEXT NOT NULL,
      updated_at       TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_agent_message_reasoning_session
      ON agent_message_reasoning (session_id, message_id);

    CREATE TABLE IF NOT EXISTS agent_reflections (
      id               INTEGER PRIMARY KEY AUTOINCREMENT,
      run_id           TEXT NOT NULL,
      turn_id          TEXT,
      complete         INTEGER NOT NULL DEFAULT 1,
      reason           TEXT NOT NULL DEFAULT '',
      candidate_text   TEXT NOT NULL DEFAULT '',
      feedback_text    TEXT NOT NULL DEFAULT '',
      created_at       TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS agent_memories (
      id                    INTEGER PRIMARY KEY AUTOINCREMENT,
      agent_id              TEXT NOT NULL,
      run_id                TEXT,
      kind                  TEXT NOT NULL,
      content               TEXT NOT NULL,
      importance            INTEGER NOT NULL DEFAULT 0,
      confidence            REAL NOT NULL DEFAULT 0,
      source_event_ids_json TEXT NOT NULL DEFAULT '[]',
      status                TEXT NOT NULL DEFAULT 'candidate',
      created_at            TEXT NOT NULL,
      updated_at            TEXT NOT NULL,
      expires_at            TEXT
    );

    CREATE TABLE IF NOT EXISTS agent_context_snapshots (
      id            INTEGER PRIMARY KEY AUTOINCREMENT,
      run_id        TEXT NOT NULL,
      turn_id       TEXT,
      phase         TEXT,
      direction     TEXT NOT NULL,
      messages_json TEXT NOT NULL,
      chars         INTEGER NOT NULL DEFAULT 0,
      created_at    TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS agent_state_checkpoints (
      run_id      TEXT PRIMARY KEY,
      state_json  TEXT NOT NULL,
      updated_at  TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_agent_run_events_run_seq
      ON agent_run_events (run_id, seq);
    CREATE INDEX IF NOT EXISTS idx_agent_tool_calls_session
      ON agent_tool_calls (session_id, round_no, id);
    CREATE INDEX IF NOT EXISTS idx_agent_tool_events_call_seq
      ON agent_tool_events (tool_call_id, seq);
    CREATE INDEX IF NOT EXISTS idx_agent_memories_agent_status
      ON agent_memories (agent_id, status, importance DESC);
  `);

  const missingEnds = db
    .prepare(
      `SELECT c.tool_call_id, c.run_id, c.tool_name, c.result_text,
              c.status, c.ok, c.details_json, c.ended_at, c.started_at
         FROM agent_tool_calls c
        WHERE NOT EXISTS (
          SELECT 1 FROM agent_tool_events e
           WHERE e.tool_call_id = c.tool_call_id AND e.phase = 'end'
        )`,
    )
    .all() as Record<string, unknown>[];
  const nextSeq = db.prepare(
    'SELECT COALESCE(MAX(seq), 0) + 1 AS seq FROM agent_tool_events WHERE tool_call_id = ?',
  );
  const insertEvent = db.prepare(
    `INSERT INTO agent_tool_events
       (tool_call_id, run_id, seq, phase, summary, result_excerpt,
        status, ok, details_json, created_at)
     VALUES (?, ?, ?, 'end', ?, ?, ?, ?, ?, ?)`,
  );
  for (const row of missingEnds) {
    const toolCallId = String(row.tool_call_id);
    const seq = Number((nextSeq.get(toolCallId) as { seq: number }).seq) || 1;
    insertEvent.run(
      toolCallId,
      row.run_id === null || row.run_id === undefined ? null : String(row.run_id),
      seq,
      `完成 ${String(row.tool_name ?? '')}`.trim(),
      String(row.result_text ?? '').slice(0, 4000),
      String(row.status ?? 'ok'),
      Number(row.ok ?? 1) === 1 ? 1 : 0,
      String(row.details_json ?? '{}'),
      String(row.ended_at ?? row.started_at ?? nowIso()),
    );
  }

  dbCache.set(agentId, db);
  return db;
}

export function startAgentRun(input: {
  agentId: string;
  runId: string;
  processId?: string;
  threadId?: string;
  sessionId?: string;
  roundId?: string;
  metadata?: Record<string, unknown>;
}): void {
  const db = getAgentPrivateDb(input.agentId);
  db.prepare(
    `INSERT INTO agent_runs
       (run_id, agent_id, process_id, thread_id, session_id, round_id,
        status, started_at, metadata_json)
     VALUES (?, ?, ?, ?, ?, ?, 'running', ?, ?)
     ON CONFLICT(run_id) DO NOTHING`,
  ).run(
    input.runId,
    input.agentId,
    input.processId ?? null,
    input.threadId ?? null,
    input.sessionId ?? null,
    input.roundId ?? null,
    nowIso(),
    json(input.metadata ?? {}),
  );
}

export function finishAgentRun(input: {
  agentId: string;
  runId: string;
  status: 'done' | 'error' | 'stopped';
  stopReason?: string | null;
  finalReason?: string | null;
  errorCode?: string | null;
  errorMsg?: string | null;
}): void {
  const db = getAgentPrivateDb(input.agentId);
  db.prepare(
    `UPDATE agent_runs
        SET status = ?, stop_reason = ?, final_reason = ?,
            error_code = ?, error_msg = ?, ended_at = ?
      WHERE run_id = ?`,
  ).run(
    input.status,
    input.stopReason ?? null,
    input.finalReason ?? null,
    input.errorCode ?? null,
    input.errorMsg ?? null,
    nowIso(),
    input.runId,
  );
}

export function appendAgentRunEvent(input: {
  agentId: string;
  runId: string;
  turnId?: string | null;
  seq: number;
  kind: string;
  payload?: Record<string, unknown>;
}): void {
  const db = getAgentPrivateDb(input.agentId);
  db.prepare(
    `INSERT INTO agent_run_events
       (run_id, turn_id, seq, kind, payload_json, created_at)
     VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(run_id, seq) DO NOTHING`,
  ).run(
    input.runId,
    input.turnId ?? null,
    input.seq,
    input.kind,
    json(input.payload ?? {}),
    nowIso(),
  );
}

export function appendAgentToolCall(input: {
  agentId: string;
  agentName?: string | null;
  toolCallId: string;
  toolCallNo?: string | null;
  runId?: string | null;
  turnId?: string | null;
  modelCallId?: string | null;
  sessionId?: string | null;
  roundId?: string | null;
  roundNo?: number;
  processId?: string | null;
  threadId?: string | null;
  toolName: string;
  source?: string | null;
  owner?: string | null;
  toolId?: string | null;
  capability?: string | null;
  args?: Record<string, unknown>;
  result?: string;
  status?: string;
  ok?: boolean;
  code?: string | null;
  evidence?: unknown[];
  details?: Record<string, unknown>;
  startedAt?: string | null;
  endedAt?: string | null;
  durationMs?: number;
  terminateVote?: boolean;
}): void {
  const db = getAgentPrivateDb(input.agentId);
  db.prepare(
    `INSERT INTO agent_tool_calls
       (tool_call_id, tool_call_no, run_id, turn_id, model_call_id,
        session_id, round_id, round_no, agent_id, agent_name, process_id, thread_id,
        tool_name, source, owner, tool_id, capability,
        args_json, result_text, status, ok, code,
        evidence_json, details_json, started_at, ended_at, duration_ms, terminate_vote)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(tool_call_id) DO UPDATE SET
       tool_call_no = excluded.tool_call_no,
       run_id = excluded.run_id,
       turn_id = excluded.turn_id,
       model_call_id = excluded.model_call_id,
       session_id = excluded.session_id,
       round_id = excluded.round_id,
       round_no = excluded.round_no,
       process_id = excluded.process_id,
       thread_id = excluded.thread_id,
       tool_name = excluded.tool_name,
       source = excluded.source,
       owner = excluded.owner,
       tool_id = excluded.tool_id,
       capability = excluded.capability,
       args_json = excluded.args_json,
       result_text = excluded.result_text,
       status = excluded.status,
       ok = excluded.ok,
       code = excluded.code,
       evidence_json = excluded.evidence_json,
       details_json = excluded.details_json,
       started_at = excluded.started_at,
       ended_at = excluded.ended_at,
       duration_ms = excluded.duration_ms,
       terminate_vote = excluded.terminate_vote`,
  ).run(
    input.toolCallId,
    input.toolCallNo ?? null,
    input.runId ?? null,
    input.turnId ?? null,
    input.modelCallId ?? null,
    input.sessionId ?? null,
    input.roundId ?? null,
    input.roundNo ?? 0,
    input.agentId,
    input.agentName ?? null,
    input.processId ?? null,
    input.threadId ?? null,
    input.toolName,
    input.source ?? null,
    input.owner ?? null,
    input.toolId ?? null,
    input.capability ?? null,
    json(input.args ?? {}, '{}'),
    input.result ?? '',
    input.status ?? 'ok',
    input.ok === false ? 0 : 1,
    input.code ?? null,
    json(input.evidence ?? [], '[]'),
    json(input.details ?? {}, '{}'),
    input.startedAt ?? null,
    input.endedAt ?? null,
    input.durationMs ?? 0,
    input.terminateVote ? 1 : 0,
  );
}

export function appendAgentToolEvent(input: {
  agentId: string;
  toolCallId: string;
  runId?: string | null;
  phase: string;
  summary?: string;
  resultExcerpt?: string;
  status?: string;
  ok?: boolean;
  details?: Record<string, unknown>;
}): number {
  const db = getAgentPrivateDb(input.agentId);
  const row = db
    .prepare('SELECT COALESCE(MAX(seq), 0) + 1 AS seq FROM agent_tool_events WHERE tool_call_id = ?')
    .get(input.toolCallId) as { seq: number };
  const seq = Number(row.seq) || 1;
  db.prepare(
    `INSERT INTO agent_tool_events
       (tool_call_id, run_id, seq, phase, summary, result_excerpt,
        status, ok, details_json, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(tool_call_id, seq) DO NOTHING`,
  ).run(
    input.toolCallId,
    input.runId ?? null,
    seq,
    input.phase,
    input.summary ?? '',
    input.resultExcerpt ?? '',
    input.status ?? 'ok',
    input.ok === false ? 0 : 1,
    json(input.details ?? {}),
    nowIso(),
  );
  return seq;
}

export function appendAgentMessageReasoning(input: {
  agentId: string;
  messageId: number;
  sessionId?: string | null;
  roundId?: string | null;
  reasoning: string;
  createdAt?: string;
}): void {
  if (!input.reasoning) return;
  const db = getAgentPrivateDb(input.agentId);
  const now = input.createdAt ?? nowIso();
  db.prepare(
    `INSERT INTO agent_message_reasoning
       (message_id, session_id, round_id, agent_id, reasoning, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(message_id) DO UPDATE SET
       session_id = excluded.session_id,
       round_id = excluded.round_id,
       reasoning = excluded.reasoning,
       updated_at = excluded.updated_at`,
  ).run(
    input.messageId,
    input.sessionId ?? null,
    input.roundId ?? null,
    input.agentId,
    input.reasoning,
    now,
    nowIso(),
  );
}

export function listAgentMessageReasoning(input: {
  agentId: string;
  sessionId?: string;
  messageIds?: number[];
}): Map<number, string> {
  const db = getAgentPrivateDb(input.agentId);
  const conditions: string[] = [];
  const args: (string | number)[] = [];
  if (input.sessionId) {
    conditions.push('session_id = ?');
    args.push(input.sessionId);
  }
  if (input.messageIds && input.messageIds.length > 0) {
    conditions.push(`message_id IN (${input.messageIds.map(() => '?').join(', ')})`);
    args.push(...input.messageIds);
  }
  const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
  const rows = db
    .prepare(`SELECT message_id, reasoning FROM agent_message_reasoning ${where}`)
    .all(...args) as { message_id: number; reasoning: string }[];
  return new Map(rows.map((row) => [Number(row.message_id), String(row.reasoning ?? '')]));
}

export function appendAgentReflection(input: {
  agentId: string;
  runId: string;
  turnId?: string | null;
  complete: boolean;
  reason: string;
  candidateText?: string;
  feedbackText?: string;
}): void {
  const db = getAgentPrivateDb(input.agentId);
  db.prepare(
    `INSERT INTO agent_reflections
       (run_id, turn_id, complete, reason, candidate_text, feedback_text, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    input.runId,
    input.turnId ?? null,
    input.complete ? 1 : 0,
    input.reason,
    input.candidateText ?? '',
    input.feedbackText ?? '',
    nowIso(),
  );
}

export function listPrivateToolCalls(input: {
  agentId: string;
  sessionId: string;
}): Record<string, unknown>[] {
  const db = getAgentPrivateDb(input.agentId);
  return db
    .prepare(
      `SELECT * FROM agent_tool_calls
        WHERE session_id = ?
        ORDER BY round_no ASC, id ASC`,
    )
    .all(input.sessionId) as Record<string, unknown>[];
}
