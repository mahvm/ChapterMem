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
  | { type: 'save_chapter_draft'; payload: SaveChapterDraftCommandInput };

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
