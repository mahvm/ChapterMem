export const CHAPTER_TITLE_EVENT = 'chaptermem:chapter-title';

export type ChapterTitleEventDetail = {
  bookId: string;
  idx: number;
  title: string;
};
