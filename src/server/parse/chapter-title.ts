export type ChapterKind = 'chapter' | '番外' | '序章' | '楔子' | '尾声';

const CN_NUM = '[0-9零一二三四五六七八九十百千两]';
const CHAPTER_ORDINAL_RE = new RegExp(`^第\\s*${CN_NUM}+\\s*章`);
const EXTRA_ORDINAL_RE = /^(番外|序章|楔子|尾声)\s*[0-9零一二三四五六七八九十百千两]*/;

/** 显示用标签：正文「第12章」，番外「番外2」，序章「序章」。ordinal 现在来自 idx。 */
export function chapterLabel(kind: ChapterKind, ordinal: number | null): string {
  if (kind === 'chapter') return ordinal === null ? '未编号' : `第${ordinal}章`;
  return ordinal === null ? kind : `${kind}${ordinal}`;
}

/** 标题里是否已经带有章节序号，避免迁移或展示时重复补前缀。 */
export function hasChapterOrdinal(title: string): boolean {
  const value = String(title ?? '').trim();
  if (!value) return false;
  return CHAPTER_ORDINAL_RE.test(value) || EXTRA_ORDINAL_RE.test(value);
}

/** 把「背锅侠」补成「第20章 背锅侠」；已经是完整标题则原样保留。 */
export function buildFullChapterTitle(
  title: string,
  ordinal: number | null,
  kind: ChapterKind,
): string {
  const value = String(title ?? '').trim();
  if (!value) return chapterLabel(kind, ordinal);
  if (hasChapterOrdinal(value)) return value;

  const label = chapterLabel(kind, ordinal);
  return label ? `${label} ${value}` : value;
}

/**
 * 参考写作工具的目录显示逻辑：
 * - 空标题显示「未命名章节」
 * - 已有章节序号则原样显示（即使用户把「章」删掉，也先显示原始字符串）
 * - 没有章节序号时按 idx 补前缀
 */
export function formatChapterTitle(
  title: string,
  ordinal: number,
  kind: ChapterKind,
): string {
  const value = String(title ?? '').trim();
  if (!value) return '未命名章节';
  if (hasChapterOrdinal(value)) return value;

  const label = chapterLabel(kind, ordinal);
  return label ? `${label} ${value}` : value;
}
