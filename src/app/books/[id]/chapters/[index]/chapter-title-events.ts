export const CHAPTER_TITLE_EVENT = 'chaptermem:chapter-title';
export const CHAPTER_CHARS_EVENT = 'chaptermem:chapter-chars';

export type ChapterTitleEventDetail = {
  bookId: string;
  idx: number;
  title: string;
};

export type ChapterCharsEventDetail = {
  bookId: string;
  idx: number;
  chars: number;
};
