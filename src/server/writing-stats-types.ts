export type WritingSource = 'manual' | 'ai';

export type WritingEventInput = {
  bookId: string;
  idx: number;
  source: WritingSource;
  chars: number;
  note?: string;
};

export type WritingTargets = {
  manualDaily: number;
  aiDaily: number;
};
