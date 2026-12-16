export const FONT_PRESETS = {
  default: 'var(--font-geist-sans), ui-sans-serif, system-ui, sans-serif',
  serif: 'Songti SC, SimSun, Noto Serif CJK SC, Georgia, serif',
  kai: 'KaiTi, STKaiti, KaiTi_GB2312, serif',
  sans: 'Source Han Sans SC, Microsoft YaHei, Arial, sans-serif',
} as const;

export type FontPreset = keyof typeof FONT_PRESETS;

export function fontFamilyCss(preset: FontPreset): string {
  return FONT_PRESETS[preset];
}

/**
 * 一键整理章节正文排版。
 *
 * 参考写作工具的行为：
 * - 统一换行符
 * - 删除空行/空段落
 * - 删除段首缩进空格
 * - 合并段内多余空格
 *
 * 不拆分句子，不删章节标题，不改正文措辞。
 */
export function formatChapterBody(input: string): string {
  return input
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((line) =>
      line
        .replace(/^[\s\u00A0\u3000]+/, '')
        .replace(/[\s\u00A0\u3000]+$/, '')
        .replace(/[ \t\u00A0]{2,}/g, ' '),
    )
    .filter(Boolean)
    .join('\n');
}
