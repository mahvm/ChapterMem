const DIGITS: Record<string, number> = {
  零: 0, 〇: 0, 一: 1, 二: 2, 两: 2, 三: 3, 四: 4,
  五: 5, 六: 6, 七: 7, 八: 8, 九: 9,
};

const UNITS: Record<string, number> = { 十: 10, 百: 100, 千: 1000, 万: 10000 };

/**
 * 把章节编号转成整数。支持纯阿拉伯数字、中文数字，以及两者混排。
 */
export function cnToInt(raw: string | null | undefined): number {
  const s = String(raw ?? '').replace(/\s/g, '');
  if (!s) return 0;
  if (/^\d+$/.test(s)) return Number(s);

  let total = 0;
  let section = 0;
  let num = 0;

  for (const ch of s) {
    if (ch in DIGITS) {
      num = DIGITS[ch];
    } else if (ch in UNITS) {
      const unit = UNITS[ch];
      if (unit === 10000) {
        section = (section + num) * unit;
        total += section;
        section = 0;
      } else {
        section += (num || 1) * unit;
      }
      num = 0;
    }
  }

  return total + section + num;
}
