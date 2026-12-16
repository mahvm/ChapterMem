import Link from 'next/link';
import { connection } from 'next/server';
import {
  getWritingStatsView,
  getWritingTargets,
  type WritingDayStat,
} from '@/server/writing-stats';
import { formatCount } from '@/server/books';
import { WorkspaceShell } from '../workspace-shell';
import { StatsTargetsForm } from './StatsTargetsForm';

export const instant = false;

type Period = 7 | 15 | 30;

function percent(part: number, total: number): number {
  if (total <= 0) return 0;
  return Math.round((part / total) * 100);
}

function FeatherIcon({ className = 'size-8' }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} fill="currentColor" aria-hidden="true">
      <path d="M20.2 3.8c-1.7-1.7-5.3-1.5-8.4 1.6l-1.4 1.4-1.7-.2a6 6 0 0 0-4.4 1.6L2.5 10l2.1.4-1.7 1.7 1.4 1.4 1.7-1.7.4 2.1 1.8-1.8c1.1-1.1 1.6-2.7 1.6-4.4l-.2-1.7 1.4-1.4c3.1-3.1 5.3-4.9 6.4-5.8Z" />
      <path d="M4 20h16v1H4z" />
    </svg>
  );
}

function RobotIcon({ className = 'size-8' }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} fill="currentColor" aria-hidden="true">
      <path d="M12 2a1 1 0 0 1 1 1v1h4a4 4 0 0 1 4 4v9a4 4 0 0 1-4 4H7a4 4 0 0 1-4-4V8a4 4 0 0 1 4-4h4V3a1 1 0 0 1 1-1ZM7 10a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3Zm10 0a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3ZM9 16h6v1H9z" />
    </svg>
  );
}

function linePoints(days: WritingDayStat[], field: 'manual' | 'ai', max: number): string {
  if (days.length === 0) return '';
  return days
    .map((day, index) => {
      const x = days.length === 1 ? 500 : (index / (days.length - 1)) * 1000;
      const y = 190 - (day[field] / max) * 170;
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');
}

function TrendChart({ days }: { days: WritingDayStat[] }) {
  const max = Math.max(1, ...days.map((day) => day.total));
  const manualPoints = linePoints(days, 'manual', max);
  const aiPoints = linePoints(days, 'ai', max);

  return (
    <div className="mt-4 h-52 overflow-hidden rounded-xl border border-zinc-200 bg-zinc-50/60 dark:border-zinc-800 dark:bg-zinc-950/60">
      <svg viewBox="0 0 1000 200" preserveAspectRatio="none" className="size-full">
        {[40, 90, 140, 190].map((y) => (
          <line
            key={y}
            x1="0"
            x2="1000"
            y1={y}
            y2={y}
            stroke="currentColor"
            className="text-zinc-200 dark:text-zinc-800"
            strokeWidth="1"
          />
        ))}
        {manualPoints && (
          <polyline
            points={manualPoints}
            fill="none"
            stroke="#0ea5e9"
            strokeWidth="3"
            vectorEffect="non-scaling-stroke"
          />
        )}
        {aiPoints && (
          <polyline
            points={aiPoints}
            fill="none"
            stroke="#8b5cf6"
            strokeWidth="3"
            vectorEffect="non-scaling-stroke"
          />
        )}
      </svg>
    </div>
  );
}

function monthCells(todayDay: string): string[] {
  const [year, month] = todayDay.split('-').map(Number);
  const daysInMonth = new Date(year, month, 0).getDate();
  const leading = (new Date(year, month - 1, 1).getDay() + 6) % 7;
  return [
    ...Array.from({ length: leading }, () => ''),
    ...Array.from({ length: daysInMonth }, (_, index) =>
      `${year}-${String(month).padStart(2, '0')}-${String(index + 1).padStart(2, '0')}`,
    ),
  ];
}

function Ring({ value, color }: { value: number; color: string }) {
  const percentValue = Math.min(100, Math.max(0, value));
  return (
    <div
      className="flex size-16 shrink-0 items-center justify-center rounded-full"
      style={{
        background: `conic-gradient(${color} ${percentValue * 3.6}deg, rgb(228 228 231) 0deg)`,
      }}
    >
      <div className="flex size-12 items-center justify-center rounded-full bg-white text-xs font-semibold tabular-nums dark:bg-zinc-950">
        {percentValue}%
      </div>
    </div>
  );
}

export default async function StatsPage({
  searchParams,
}: {
  searchParams: Promise<{ period?: string }>;
}) {
  await connection();
  const { period: periodParam } = await searchParams;
  const parsedPeriod = Number(periodParam);
  const period: Period =
    parsedPeriod === 7 || parsedPeriod === 15 || parsedPeriod === 30 ? parsedPeriod : 30;

  const stats = getWritingStatsView();
  const targets = getWritingTargets();
  const trend = period === 7 ? stats.trend7 : period === 15 ? stats.trend15 : stats.trend30;
  const trendManual = trend.reduce((sum, day) => sum + day.manual, 0);
  const trendAi = trend.reduce((sum, day) => sum + day.ai, 0);
  const trendTotal = trendManual + trendAi;

  const monthManual = stats.month.reduce((sum, day) => sum + day.manual, 0);
  const monthAi = stats.month.reduce((sum, day) => sum + day.ai, 0);
  const monthTotal = monthManual + monthAi;
  const monthMap = new Map(stats.month.map((day) => [day.day, day]));
  const cells = monthCells(stats.todayStat.day);
  const calendarMonth = stats.todayStat.day.slice(0, 7);
  const manualProgress = targets.manualDaily > 0 ? percent(stats.todayStat.manual, targets.manualDaily) : 0;
  const aiProgress = targets.aiDaily > 0 ? percent(stats.todayStat.ai, targets.aiDaily) : 0;

  return (
    <WorkspaceShell active="stats">
      <div className="mb-6 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="home-serif text-2xl font-semibold tracking-tight text-zinc-900 sm:text-3xl dark:text-zinc-50">
            码字统计
          </h1>
          <p className="mt-2 text-sm text-zinc-500 dark:text-zinc-400">
            只统计新建作品 · 人工和 AI 分开记账 · 书架资料不进入统计
          </p>
        </div>
        <p className="text-xs text-zinc-400">统计口径：不含空白字符，包含标点</p>
      </div>

      <div className="grid gap-4 xl:grid-cols-12">
        <section className="home-card p-5 xl:col-span-4">
          <h2 className="home-serif text-sm font-semibold text-zinc-900 dark:text-zinc-100">
            今日概览
          </h2>
          <div className="mt-4 flex items-center justify-between gap-3">
            <p className="text-4xl font-bold tracking-tight tabular-nums text-zinc-900 dark:text-zinc-50">
              {stats.todayStat.day.slice(5)}
            </p>
            <div className="text-right">
              <p className="text-xs text-zinc-400">今日总字数</p>
              <p className="mt-1 text-3xl font-semibold tabular-nums text-zinc-900 dark:text-zinc-50">
                {formatCount(stats.todayStat.total)}
                <span className="ml-1 text-xs font-normal text-zinc-400">字</span>
              </p>
            </div>
          </div>

          <div className="mt-6 flex flex-col gap-3">
            <div className="flex items-center justify-between rounded-xl border border-rose-200 bg-rose-50/50 p-4 dark:border-rose-950 dark:bg-rose-950/20">
              <div>
                <p className="text-sm font-semibold text-rose-700 dark:text-rose-400">古法码字</p>
                <p className="mt-2 text-2xl font-semibold tabular-nums text-zinc-900 dark:text-zinc-100">
                  {formatCount(stats.todayStat.manual)}
                  <span className="ml-1 text-xs font-normal text-zinc-400">字</span>
                </p>
                <p className="mt-1 text-[11px] text-rose-600 dark:text-rose-400">
                  {percent(stats.todayStat.manual, stats.todayStat.total)}%
                </p>
              </div>
              <span className="text-rose-300 dark:text-rose-800">
                <FeatherIcon />
              </span>
            </div>

            <div className="flex items-center justify-between rounded-xl border border-zinc-200 bg-zinc-50 p-4 dark:border-zinc-800 dark:bg-zinc-900/50">
              <div>
                <p className="text-sm font-semibold text-zinc-600 dark:text-zinc-300">AI 码字</p>
                <p className="mt-2 text-2xl font-semibold tabular-nums text-zinc-900 dark:text-zinc-100">
                  {formatCount(stats.todayStat.ai)}
                  <span className="ml-1 text-xs font-normal text-zinc-400">字</span>
                </p>
                <p className="mt-1 text-[11px] text-zinc-400">
                  {percent(stats.todayStat.ai, stats.todayStat.total)}%
                </p>
              </div>
              <span className="text-zinc-300 dark:text-zinc-600">
                <RobotIcon />
              </span>
            </div>
          </div>
          <p className="mt-4 text-[11px] text-zinc-400">* 占比基于今日总字数统计</p>
        </section>

        <section className="home-card p-5 xl:col-span-8">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex rounded-lg border border-zinc-200 p-0.5 dark:border-zinc-800">
              {([7, 15, 30] as Period[]).map((item) => (
                <Link
                  key={item}
                  href={`/stats?period=${item}`}
                  className={`rounded-md px-3 py-1 text-xs ${
                    period === item
                      ? 'bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-900'
                      : 'text-zinc-500'
                  }`}
                >
                  {item}天
                </Link>
              ))}
            </div>
            <div className="flex flex-wrap gap-4 text-[11px] text-zinc-400">
              <span>古法 <strong className="text-sky-600 dark:text-sky-400">{formatCount(trendManual)}</strong></span>
              <span>AI <strong className="text-violet-600 dark:text-violet-400">{formatCount(trendAi)}</strong></span>
              <span>累计 <strong className="text-zinc-600 dark:text-zinc-300">{formatCount(trendTotal)}</strong></span>
            </div>
          </div>

          <div className="mt-4 flex items-center gap-4 text-[11px] text-zinc-400">
            <span className="flex items-center gap-1.5"><span className="size-2 rounded-full bg-sky-500" />古法码字</span>
            <span className="flex items-center gap-1.5"><span className="size-2 rounded-full bg-violet-500" />AI码字</span>
          </div>

          <TrendChart days={trend} />
        </section>

        <section className="home-card p-5 xl:col-span-9">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="home-serif text-sm font-semibold text-zinc-900 dark:text-zinc-100">
              码字日历
            </h2>
            <p className="text-xs text-zinc-400">{calendarMonth}</p>
          </div>

          <div className="mt-4 grid gap-3 sm:grid-cols-3">
            <div className="rounded-xl border border-sky-200 p-3 dark:border-sky-900">
              <p className="text-[11px] text-sky-700 dark:text-sky-400">古法码字</p>
              <p className="mt-1 text-lg font-semibold tabular-nums">{formatCount(monthManual)}</p>
              <p className="mt-1 text-[10px] text-zinc-400">日均 {formatCount(Math.round(monthManual / new Date().getDate()))}</p>
            </div>
            <div className="rounded-xl border border-violet-200 p-3 dark:border-violet-900">
              <p className="text-[11px] text-violet-700 dark:text-violet-400">AI 码字</p>
              <p className="mt-1 text-lg font-semibold tabular-nums">{formatCount(monthAi)}</p>
              <p className="mt-1 text-[10px] text-zinc-400">日均 {formatCount(Math.round(monthAi / new Date().getDate()))}</p>
            </div>
            <div className="rounded-xl border border-zinc-200 p-3 dark:border-zinc-800">
              <p className="text-[11px] text-zinc-400">合计</p>
              <p className="mt-1 text-lg font-semibold tabular-nums">{formatCount(monthTotal)}</p>
              <p className="mt-1 text-[10px] text-zinc-400">日均 {formatCount(Math.round(monthTotal / new Date().getDate()))}</p>
            </div>
          </div>

          <div className="mt-4 overflow-hidden rounded-xl border border-[#d9c9bd] bg-white/50 dark:border-zinc-800 dark:bg-zinc-950/40">
            <div className="grid grid-cols-7 border-b border-[#d9c9bd] bg-[#faf7f4] text-center text-xs text-zinc-600 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-300">
              {['一', '二', '三', '四', '五', '六', '日'].map((label) => (
                <span key={label} className="py-2">{label}</span>
              ))}
            </div>

            <div className="grid grid-cols-7">
              {cells.map((day, index) => {
                const stat = day ? monthMap.get(day) : null;
                const isToday = day === stats.todayStat.day;
                const borderClass = index % 7 !== 6
                  ? 'border-r border-[#d9c9bd] dark:border-zinc-800'
                  : '';
                return (
                  <div
                    key={day || `empty-${index}`}
                    className={`flex min-h-20 flex-col justify-center p-2 text-xs tabular-nums sm:min-h-24 ${borderClass} ${
                      index < cells.length - 7
                        ? 'border-b border-[#d9c9bd] dark:border-zinc-800'
                        : ''
                    } ${isToday ? 'bg-rose-50 dark:bg-rose-950/30' : ''}`}
                  >
                    <div className="flex items-start justify-between gap-1">
                      {day ? (
                        <span className={`font-medium ${isToday ? 'text-rose-700 dark:text-rose-300' : 'text-zinc-700 dark:text-zinc-300'}`}>
                          {Number(day.slice(8))}
                        </span>
                      ) : (
                        <span />
                      )}
                      {stat?.manual ? (
                        <span className="text-rose-400 dark:text-rose-600">
                          <FeatherIcon className="size-3.5" />
                        </span>
                      ) : null}
                    </div>

                    <div className="mt-2 flex flex-col items-end gap-1">
                      {stat?.manual ? (
                        <span className="text-sm font-semibold text-rose-700 dark:text-rose-400">
                          {stat.manual}
                        </span>
                      ) : null}
                      {stat?.ai ? (
                        <span className="flex items-center gap-1 text-sm font-semibold text-zinc-600 dark:text-zinc-300">
                          <RobotIcon className="size-3.5" />
                          {stat.ai}
                        </span>
                      ) : null}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </section>

        <section className="home-card p-5 xl:col-span-3">
          <div>
            <p className="text-xs font-semibold text-zinc-800 dark:text-zinc-100">古法码字进度</p>
            <div className="mt-4 flex items-center gap-4">
              <Ring value={manualProgress} color="#0ea5e9" />
              <div className="flex-1 text-[11px] text-zinc-400">
                <p className="flex justify-between"><span>今日进度</span><strong>{manualProgress}%</strong></p>
                <p className="mt-1 flex justify-between"><span>目标</span><strong>{formatCount(targets.manualDaily)}</strong></p>
                <p className="mt-1 flex justify-between"><span>已完成</span><strong>{formatCount(stats.todayStat.manual)}</strong></p>
              </div>
            </div>
            <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-zinc-100 dark:bg-zinc-900">
              <span className="block h-full bg-sky-500" style={{ width: `${manualProgress}%` }} />
            </div>
          </div>

          <div className="mt-5 border-t border-zinc-200 pt-5 dark:border-zinc-800">
            <p className="text-xs font-semibold text-zinc-800 dark:text-zinc-100">AI 码字进度</p>
            <div className="mt-4 flex items-center gap-4">
              <Ring value={aiProgress} color="#8b5cf6" />
              <div className="flex-1 text-[11px] text-zinc-400">
                <p className="flex justify-between"><span>今日进度</span><strong>{aiProgress}%</strong></p>
                <p className="mt-1 flex justify-between"><span>目标</span><strong>{formatCount(targets.aiDaily)}</strong></p>
                <p className="mt-1 flex justify-between"><span>已完成</span><strong>{formatCount(stats.todayStat.ai)}</strong></p>
              </div>
            </div>
            <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-zinc-100 dark:bg-zinc-900">
              <span className="block h-full bg-violet-500" style={{ width: `${aiProgress}%` }} />
            </div>
          </div>

          <div className="mt-5 rounded-xl bg-zinc-50 p-3 text-[11px] text-zinc-500 dark:bg-zinc-950 dark:text-zinc-400">
            <p className="flex justify-between"><span>每日总目标</span><strong>{formatCount(targets.manualDaily + targets.aiDaily)}</strong></p>
            <p className="mt-1 flex justify-between"><span>今日总字数</span><strong>{formatCount(stats.todayStat.total)}</strong></p>
            <p className="mt-1 flex justify-between"><span>本月累计</span><strong>{formatCount(monthTotal)}</strong></p>
          </div>

          <StatsTargetsForm manualDaily={targets.manualDaily} aiDaily={targets.aiDaily} />
        </section>
      </div>
    </WorkspaceShell>
  );
}
