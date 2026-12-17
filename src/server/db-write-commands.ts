import type { AiCallRecordInput } from './ai/records.ts';
import type { WritingSource, WritingTargets } from './writing-stats.ts';

export type DraftSourceEvent = {
  field: 'body' | 'body_compressed';
  source: WritingSource;
  chars: number;
  note?: string;
};

export type SaveChapterDraftCommandInput = {
  bookId: string;
  idx: number;
  title: string;
  body: string;
  bodyCompressed: string | null;
  baseRevision: number;
  sourceEvents?: DraftSourceEvent[];
};

export type SaveCompressionCommandInput = {
  bookId: string;
  idx: number;
  content: string;
  originalChars: number;
  ratioMax?: number;
  ratioMin?: number;
  model?: string | null;
  thinking?: boolean;
  agentId?: string | null;
  agentName?: string | null;
};

export type DbWriteParam = string | number | bigint | null | Uint8Array;

export type SqlWrite = {
  sql: string;
  params?: DbWriteParam[];
};

export type SqlWriteBatch = {
  statements: SqlWrite[];
  /** 多条写必须原子执行时开启，默认单条也走同一入口。 */
  transaction?: boolean;
  /** 返回最后一条 INSERT 的自增 id。 */
  returnLastInsertRowid?: boolean;
};

export type DbWriteCommand =
  | { type: 'record_writing_event'; payload: {
      bookId: string;
      idx: number;
      source: WritingSource;
      chars: number;
      note?: string;
    } }
  | { type: 'save_writing_targets'; payload: WritingTargets }
  | { type: 'record_ai_call'; payload: AiCallRecordInput }
  | { type: 'save_compression'; payload: SaveCompressionCommandInput }
  | { type: 'save_chapter_draft'; payload: SaveChapterDraftCommandInput }
  | { type: 'sql'; payload: SqlWriteBatch };

export type DbWriteRequest = {
  id: number;
  command: DbWriteCommand;
};

export type DbWriteResponse =
  | { id: number; ok: true; result?: unknown }
  | { id: number; ok: false; error: string };

export type ChapterDraftSaveResult = {
  ok: boolean;
  saved: boolean;
  conflict?: boolean;
  revision: number;
  title: string;
  body: string;
  bodyCompressed: string | null;
  chars: number;
};
