import { getDb } from './db.ts';
import type { DbWriteCommand } from './db-write-commands.ts';
import { runSqlWriteCore } from './sql-write-core.ts';
import { insertAiCallRecord } from './ai/records-core.ts';
import { saveChapterDraftCore } from './books-write-core.ts';
import { saveCompressionCore } from './compression-write-core.ts';
import {
  insertWritingEvent,
  saveWritingTargetsCore,
} from './writing-stats-core.ts';

export function executeDbWrite(command: DbWriteCommand): unknown {
  const db = getDb();

  switch (command.type) {
    case 'record_writing_event':
      return insertWritingEvent(db, command.payload);
    case 'save_writing_targets':
      return saveWritingTargetsCore(db, command.payload);
    case 'record_ai_call':
      return insertAiCallRecord(db, command.payload);
    case 'save_compression':
      return saveCompressionCore(db, command.payload);
    case 'save_chapter_draft':
      return saveChapterDraftCore(db, command.payload);
    case 'sql':
      return runSqlWriteCore(db, command.payload);
    default:
      throw new Error(`未知数据库写命令：${String((command as { type?: unknown }).type)}`);
  }
}
