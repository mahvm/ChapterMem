import { connection } from 'next/server';
import { formatCount } from '@/server/books';
import {
  getWritingStatsView,
  type WritingDayStat,
} from '@/server/writing-stats';
import { WorkspaceShell } from '../workspace-shell';

export const instant = false;

function percent(part: number, total: number): number {
  if (total <= 0) return 0;
  return Math.round((part / total) * 100);
}

function MetricCard({
  label,
  value,
  hint,
  tone = 'default',
}: {
  label: string;
  value: string;
  hint?: string;
  tone?: 'default' | 'manual' | 'ai';
}) {
  const accent =
    tone === 'manual'
      ? 'bg-sky-500'
      : tone === 'ai'
        ? 'bg-violet-500'
        : 'bg-zinc-800 dark:bg-zinc-200';

  return (
    <div className="home-card relative overflow-hidden p-4">
      <span className={`absolute inset-y-0 left-0 w-1 ${accent}`} />
      <p className="text-[11px] text-zinc-400">{label}</p>
      <p className="mt-2 text-2xl font-semibold tabular-nums text-zinc-900 dark:text-zinc-100">
        {value}
      </p>
      {hint && <p className="mt-2 text-[11px] text-zinc-400">{hint}</p>}
    </div>
  );
}

function TrendRows({ days }: { days: WritingDayStat[] }) {
  const max = Math.max(1, ...days.map((day) => day.total));

  return (
    <div className="mt-4 flex flex-col gap-2">
      {days.map((day) => (
        <div key={day.day} className="grid grid-cols-[64px_minmax(0,1fr)_90px] items-center gap-3">
          <span className="text-[10px] text-zinc-400">{day.day.slice(5)}</span>
          <div className="flex h-4 overflow-hidden rounded-full bg-zinc-100 dark:bg-zinc-900">
            <span
              className="bg-sky-500"
              style={{ width: `${(day.manual / max) * 100}%` }}
            />
            <span
              className="bg-violet-500"
              style={{ width: `${(day.ai / max) * 100}%` }}
            />
          </div>
          <span className="text-right text-[10px] tabular-nums text-zinc-400">
            {formatCount(day.total)}
          </span>
        </div>
      ))}
    </div>
  );
}

function monthMatrix(todayDay: string): (string | null)[] {
  const [year, month] = todayDay.split('-').map(Number);
  const first = new Date(year, month - 1, 1);
  const daysInMonth = new Date(year, month, 0).getDate();
  const leading = first.getDay();
  const cells: (string | null)[] = Array.from({ length: leading }, () => null);

  for (let day = 1; day <= daysInMonth; day += 1) {
    cells.push(`${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`);
  }
  return cells;
}

export default async function StatsPage() {
  await connection();
  const stats = getWritingStatsView();
  const totalToday = stats.todayStat.total;
  const todayMonth = stats.month.reduce(
    (sum, day) => ({
      manual: sum.manual + day.manual,
      ai: sum.ai + day.ai,
      total: sum.total + day.total,
    }),
    { manual: 0, ai: 0, total: 0 },
  );
  const calendarDays = monthMatrix(stats.todayStat.day);
  const monthMap = new Map(stats.month.map((day) => [day.day, day]));
  const hasEvents = stats.works.length > 0;

  return (
    <WorkspaceShell active="stats">
      <div className="mb-8">
        <h1 className="home-serif text-2xl font-semibold tracking-tight text-zinc-900 sm:text-3xl dark:text-zinc-50">
          码字统计
        </h1>
        <p className="mt-2 text-sm text-zinc-500 dark:text-zinc-400">
          只统计新建作品 · 人写与 AI 分开记账 · 书架资料不进入统计
        </p>
      </div>

      {!hasEvents && (
        <div className="home-card mb-4 px-4 py-3 text-xs text-zinc-500 dark:text-zinc-400">
          统计从现在开始记录。之后在新作品里输入正文或生成浓缩正文，就会分别计入两类账本。
        </div>
      )}

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <MetricCard label="今日总字数" value={formatCount(totalToday)} />
        <MetricCard
          label="人工码字"
          value={formatCount(stats.todayStat.manual)}
          hint={`占今日 ${percent(stats.todayStat.manual, totalToday)}%`}
          tone="manual"
        />
        <MetricCard
          label="AI 码字"
          value={formatCount(stats.todayStat.ai)}
          hint={`占今日 ${percent(stats.todayStat.ai, totalToday)}%`}
          tone="ai"
        />
        <MetricCard
          label="本月累计"
          value={formatCount(todayMonth.total)}
          hint={`人工 ${formatCount(todayMonth.manual)} · AI ${formatCount(todayMonth.ai)}`}
        />
      </div>

      <div className="mt-4 grid gap-4 xl:grid-cols-[minmax(0,1fr)_360px]">
        <section className="home-card p-4 sm:p-5">
          <div className="flex items-center justify-between gap-3">
            <h2 className="home-serif text-base font-semibold text-zinc-900 dark:text-zinc-100">
              码字趋势
            </h2>
            <div className="flex items-center gap-3 text-[10px] text-zinc-400">
              <span className="flex items-center gap-1">
                <span className="size-2 rounded-full bg-sky-500" />人工
              </span>
              <span className="flex items-center gap-1">
                <span className="size-2 rounded-full bg-violet-500" />AI
              </span>
            </div>
          </div>

          <div className="mt-4 grid gap-4 sm:grid-cols-3">
            {[
              { label: '近 7 天', days: stats.trend7 },
              { label: '近 15 天', days: stats.trend15 },
              { label: '近 30 天', days: stats.trend30 },
            ].map((group) => (
              <div key={group.label} className="rounded-xl border border-zinc-200 p-3 dark:border-zinc-800">
                <div className="flex items-center justify-between text-[11px]">
                  <span className="text-zinc-500 dark:text-zinc-400">{group.label}</span>
                  <span className="tabular-nums text-zinc-400">
                    {formatCount(group.days.reduce((sum, day) => sum + day.total, 0))}
                  </span>
                </div>
                <TrendRows days={group.days.slice(-7)} />
              </div>
            ))}
          </div>
        </section>

        <section className="home-card p-4 sm:p-5">
          <h2 className="home-serif text-base font-semibold text-zinc-900 dark:text-zinc-100">
            本月日历
          </h2>
          <p className="mt-1 text-[11px] text-zinc-400">
            人工 {formatCount(todayMonth.manual)} · AI {formatCount(todayMonth.ai)}
          </p>
          <div className="mt-4 grid grid-cols-7 gap-1 text-center text-[10px] text-zinc-400">
            {['日', '一', '二', '三', '四', '五', '六'].map((label) => (
              <span key={label}>{label}</span>
            ))}
            {calendarDays.map((day, index) => {
              const stat = day ? monthMap.get(day) : null;
              return (
                <div
                  key={day ?? `blank-${index}`}
                  className={`flex h-12 flex-col items-center justify-center rounded-md border text-[9px] ${
                    day
                      ? 'border-zinc-200 dark:border-zinc-800'
                      : 'border-transparent'
                  }`}
                >
                  {day && <span className="text-zinc-400">{Number(day.slice(8))}</span>}
                  {stat && stat.manual > 0 && (
                    <span className="text-sky-600 dark:text-sky-400">{stat.manual}</span>
                  )}
                  {stat && stat.ai > 0 && (
                    <span className="text-violet-600 dark:text-violet-400">{stat.ai}</span>
                  )}
                </div>
              );
            })}
          </div>
        </section>
      </div>

      <section className="home-card mt-4 p-4 sm:p-5">
        <h2 className="home-serif text-base font-semibold text-zinc-900 dark:text-zinc-100">
          按作品统计
        </h2>
        {stats.works.length === 0 ? (
          <p className="mt-5 text-center text-xs text-zinc-400">还没有写作记录</p>
        ) : (
          <div className="mt-4 overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="text-[10px] text-zinc-400">
                <tr className="border-b border-zinc-200 dark:border-zinc-800">
                  <th className="py-2 font-normal">作品</th>
                  <th className="py-2 text-right font-normal">人工</th>
                  <th className="py-2 text-right font-normal">AI</th>
                  <th className="py-2 text-right font-normal">合计</th>
                </tr>
              </thead>
              <tbody>
                {stats.works.map((work) => (
                  <tr key={work.bookId} className="border-b border-zinc-100 last:border-0 dark:border-zinc-900">
                    <td className="py-2.5 text-zinc-700 dark:text-zinc-300">{work.name}</td>
                    <td className="py-2.5 text-right tabular-nums text-sky-600 dark:text-sky-400">
                      {formatCount(work.manual)}
                    </td>
                    <td className="py-2.5 text-right tabular-nums text-violet-600 dark:text-violet-400">
                      {formatCount(work.ai)}
                    </td>
                    <td className="py-2.5 text-right tabular-nums text-zinc-500">
                      {formatCount(work.total)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </WorkspaceShell>
  );
}
