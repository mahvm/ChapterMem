'use client';

import { useActionState, useEffect, useMemo, useRef, useState } from 'react';
import { useFormStatus } from 'react-dom';
import {
  compressChapter,
  removeCompression,
  saveManualCompression,
  type CompressionState,
  type ManualCompressionState,
} from '@/server/compression-actions';
import {
  saveChapterBody,
  saveChapterTitle,
  type ChapterBodySaveState,
  type ChapterTitleSaveState,
} from '@/server/chapter-actions';
import {
  FONT_PRESETS,
  fontFamilyCss,
  formatChapterBody,
  type FontPreset,
} from './formatBody';
import type { ChapterKind } from '@/server/parse/chapter-title';
import { ChapterBodyEditor } from './ChapterBodyEditor';
import { CHAPTER_TITLE_EVENT } from './ChapterTitleText';

type View = 'compressed' | 'original' | 'compare';

const TABS: { value: View; label: string }[] = [
  { value: 'compressed', label: '浓缩版' },
  { value: 'original', label: '原文' },
  { value: 'compare', label: '对照' },
];

function RunButton({ hasContent, disabled }: { hasContent: boolean; disabled?: boolean }) {
  const { pending } = useFormStatus();
  return (
    <button
      type="submit"
      disabled={pending || disabled}
      className="shrink-0 rounded-md border border-zinc-200 px-3 py-1.5 text-xs text-zinc-600 transition-colors hover:bg-zinc-100 disabled:opacity-50 dark:border-zinc-800 dark:text-zinc-300 dark:hover:bg-zinc-900"
    >
      {pending ? '浓缩中…' : hasContent ? '重新压缩' : 'AI 浓缩本章'}
    </button>
  );
}

function ManualEditor({
  action,
  bookId,
  idx,
  draft,
  onDraftChange,
  onCancel,
}: {
  action: (payload: FormData) => void;
  bookId: string;
  idx: number;
  draft: string;
  onDraftChange: (value: string) => void;
  onCancel: () => void;
}) {
  const { pending } = useFormStatus();

  return (
    <form action={action} className="flex flex-col gap-2">
      <input type="hidden" name="bookId" value={bookId} />
      <input type="hidden" name="idx" value={idx} />
      <textarea
        name="content"
        value={draft}
        onChange={(event) => onDraftChange(event.target.value)}
        rows={10}
        placeholder="把手工整理的浓缩正文粘贴到这里"
        className="w-full rounded-md border border-zinc-200 bg-white px-3 py-2 text-sm leading-7 text-zinc-900 outline-none transition-colors focus:border-zinc-400 dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-100 dark:focus:border-zinc-600"
      />
      <div className="flex items-center gap-2">
        <button
          type="submit"
          disabled={pending || !draft.trim()}
          className="rounded-md bg-zinc-900 px-3 py-1.5 text-xs font-medium text-white transition-colors hover:bg-zinc-700 disabled:opacity-50 dark:bg-zinc-100 dark:text-zinc-900 dark:hover:bg-zinc-300"
        >
          {pending ? '保存中…' : '保存浓缩正文'}
        </button>
        <button
          type="button"
          onClick={onCancel}
          className="rounded-md border border-zinc-200 px-3 py-1.5 text-xs text-zinc-600 transition-colors hover:bg-zinc-100 dark:border-zinc-800 dark:text-zinc-300 dark:hover:bg-zinc-900"
        >
          取消
        </button>
      </div>
    </form>
  );
}

function QualityBadge({ ratio, ratioMin, ratioMax, isManual }: {
  ratio: number | null;
  ratioMin: number;
  ratioMax: number;
  isManual: boolean;
}) {
  let label = '未记录比例';
  let tone: 'neutral' | 'warn' | 'ok' = 'neutral';

  if (isManual) {
    label = '手工填写';
  } else if (ratio !== null) {
    if (ratio < ratioMin) {
      label = `低于下限 ${Math.round(ratioMin * 100)}%`;
      tone = 'warn';
    } else if (ratio > ratioMax) {
      label = `超出上限 ${Math.round(ratioMax * 100)}%`;
      tone = 'warn';
    } else {
      label = '比例合格';
      tone = 'ok';
    }
  }

  return (
    <span
      className={`rounded px-1.5 py-0.5 text-[10px] ${
        tone === 'warn'
          ? 'bg-amber-100 text-amber-700 dark:bg-amber-950 dark:text-amber-400'
          : tone === 'ok'
            ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-400'
            : 'bg-zinc-100 text-zinc-500 dark:bg-zinc-800 dark:text-zinc-400'
      }`}
    >
      {label}
    </span>
  );
}

function OriginalText({
  body,
  indent = true,
  paragraphSpacing = true,
  fontSize = 17,
  lineHeight = 2,
  contentWidth = 100,
  font = 'default',
}: {
  body: string;
  indent?: boolean;
  paragraphSpacing?: boolean;
  fontSize?: number;
  lineHeight?: number;
  contentWidth?: number;
  font?: FontPreset;
}) {
  const paragraphs = body.split('\n').filter((line) => line.trim() !== '');
  return (
    <article
      className="mx-auto text-zinc-800 dark:text-zinc-200"
      style={{
        maxWidth: `${contentWidth}%`,
        fontSize: `${fontSize}px`,
        lineHeight,
        fontFamily: fontFamilyCss(font),
      }}
    >
      {paragraphs.map((paragraph, index) => (
        <p
          key={index}
          className={`${indent ? 'indent-8' : ''} ${paragraphSpacing ? 'mb-4' : 'mb-0'}`}
        >
          {paragraph}
        </p>
      ))}
    </article>
  );
}

export function ChapterTextView({
  bookId,
  idx,
  chapterTitle,
  chapterKind,
  originalBody,
  initialContent,
  initialChars,
  initialRatio,
  initialModel,
  initialThinking,
  initialAgentName,
  ratioMax,
  ratioMin,
  originalChars,
  agents,
  initialAgentId,
  initialView = 'compressed',
}: {
  bookId: string;
  idx: number;
  chapterTitle: string;
  chapterKind: ChapterKind;
  originalBody: string;
  initialContent: string | null;
  initialChars: number | null;
  initialRatio: number | null;
  initialModel: string | null;
  initialThinking: boolean;
  initialAgentName: string | null;
  ratioMax: number;
  ratioMin: number;
  originalChars: number;
  agents: { id: string; name: string; model: string }[];
  initialAgentId: string | null;
  initialView?: View;
}) {
  const [state, action] = useActionState<CompressionState, FormData>(compressChapter, null);
  const [manualState, manualAction] = useActionState<ManualCompressionState, FormData>(
    saveManualCompression,
    null,
  );
  const [bodySaveState, saveBodyAction, bodySaving] = useActionState<
    ChapterBodySaveState,
    FormData
  >(saveChapterBody, null);
  const [titleSaveState, saveTitleAction, titleSaving] = useActionState<
    ChapterTitleSaveState,
    FormData
  >(saveChapterTitle, null);
  const [view, setView] = useState<View>(initialView);
  const [activeTool, setActiveTool] = useState<'typography' | 'compress' | 'preview' | null>(
    null,
  );
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(initialContent ?? '');
  const [bodyDraft, setBodyDraft] = useState(originalBody);
  const [bodyDirty, setBodyDirty] = useState(false);
  const [titleDraft, setTitleDraft] = useState(chapterTitle);
  const [titleDirty, setTitleDirty] = useState(false);
  const [titleComposing, setTitleComposing] = useState(false);
  const [indent, setIndent] = useState(true);
  const [paragraphSpacing, setParagraphSpacing] = useState(true);
  const [fontSize, setFontSize] = useState(17);
  const [lineHeight, setLineHeight] = useState(2);
  const [contentWidth, setContentWidth] = useState(100);
  const [font, setFont] = useState<FontPreset>('default');
  const [typographyLoaded, setTypographyLoaded] = useState(false);
  const lastSavedBody = useRef(originalBody);
  const pendingBody = useRef(originalBody);
  const lastSavedTitle = useRef(chapterTitle);
  const pendingTitle = useRef(chapterTitle);
  const [compressAgentId, setCompressAgentId] = useState(
    initialAgentId && agents.some((agent) => agent.id === initialAgentId)
      ? initialAgentId
      : agents[0]?.id ?? '',
  );

  const chosenAgent = useMemo(
    () => agents.find((agent) => agent.id === compressAgentId) ?? null,
    [agents, compressAgentId],
  );

  useEffect(() => {
    if (manualState?.ok) setEditing(false);
  }, [manualState]);

  useEffect(() => {
    try {
      const raw = localStorage.getItem('chaptermem:writing-typography:v1');
      if (!raw) return;
      const saved = JSON.parse(raw) as {
        indent?: boolean;
        paragraphSpacing?: boolean;
        fontSize?: number;
        lineHeight?: number;
        contentWidth?: number;
        font?: FontPreset;
      };
      if (typeof saved.indent === 'boolean') setIndent(saved.indent);
      if (typeof saved.paragraphSpacing === 'boolean') setParagraphSpacing(saved.paragraphSpacing);
      if (typeof saved.fontSize === 'number') setFontSize(saved.fontSize);
      if (typeof saved.lineHeight === 'number') setLineHeight(saved.lineHeight);
      if (typeof saved.contentWidth === 'number') setContentWidth(saved.contentWidth);
      if (saved.font && saved.font in FONT_PRESETS) setFont(saved.font);
    } catch {
      // ignore invalid local preference
    } finally {
      setTypographyLoaded(true);
    }
  }, []);

  useEffect(() => {
    if (!typographyLoaded) return;
    localStorage.setItem(
      'chaptermem:writing-typography:v1',
      JSON.stringify({ indent, paragraphSpacing, fontSize, lineHeight, contentWidth, font }),
    );
  }, [typographyLoaded, indent, paragraphSpacing, fontSize, lineHeight, contentWidth, font]);

  useEffect(() => {
    if (!bodyDirty || bodySaving) return;

    const timer = setTimeout(() => {
      pendingBody.current = bodyDraft;
      const formData = new FormData();
      formData.set('bookId', bookId);
      formData.set('idx', String(idx));
      formData.set('body', bodyDraft);
      saveBodyAction(formData);
    }, 900);

    return () => clearTimeout(timer);
  }, [bodyDirty, bodyDraft, bodySaving, bookId, idx, saveBodyAction]);

  useEffect(() => {
    if (bodySaveState?.ok) {
      lastSavedBody.current = pendingBody.current;
      setBodyDirty(bodyDraft !== pendingBody.current);
    }
  }, [bodySaveState, bodyDraft]);

  useEffect(() => {
    if (!titleDirty || titleSaving || titleComposing) return;

    const timer = setTimeout(() => {
      pendingTitle.current = titleDraft;
      const formData = new FormData();
      formData.set('bookId', bookId);
      formData.set('idx', String(idx));
      formData.set('title', titleDraft);
      saveTitleAction(formData);
    }, 160);

    return () => clearTimeout(timer);
  }, [titleDirty, titleDraft, titleSaving, titleComposing, bookId, idx, saveTitleAction]);

  useEffect(() => {
    if (titleSaveState?.ok) {
      lastSavedTitle.current = pendingTitle.current;
      setTitleDirty(titleDraft !== pendingTitle.current);
    }
  }, [titleSaveState, titleDraft]);

  const saved = manualState?.ok
    ? {
        content: manualState.content ?? initialContent,
        chars: manualState.chars ?? initialChars,
        ratio: manualState.ratio ?? initialRatio,
      }
    : state?.ok
      ? {
          content: state.content ?? initialContent,
          chars: state.chars ?? initialChars,
          ratio: state.chars && originalChars > 0 ? state.chars / originalChars : initialRatio,
        }
      : {
          content: initialContent,
          chars: initialChars,
          ratio: initialRatio,
        };

  const content = saved.content;
  const chars = saved.chars;
  const ratio = saved.ratio !== null ? Math.round(saved.ratio * 100) : null;
  const shownAgentName = manualState?.ok
    ? '手工填写'
    : state?.ok
      ? (state.agentName ?? '未记录智能体')
      : (initialAgentName ?? '未记录智能体');
  const shownModel = manualState?.ok
    ? '手工填写'
    : state?.ok
      ? (state.model ?? '未记录')
      : (initialModel ?? '未记录');
  const shownThinking = manualState?.ok
    ? false
    : state?.ok
      ? (state.thinking ?? false)
      : initialThinking;

  const bodyChars = bodyDraft.replace(/\s/g, '').length;
  const saveError = bodySaveState?.error ?? titleSaveState?.error ?? null;
  const saveLoading = bodySaving || titleSaving;
  const saveDirty = bodyDirty || titleDirty;
  const saveLabel = saveError
    ? '保存失败'
    : saveLoading
      ? '保存中…'
      : saveDirty
        ? '有未保存修改'
        : '已保存';

  const originalEditor = (
    <ChapterBodyEditor
      value={bodyDraft}
      onChange={(next) => {
        setBodyDraft(next);
        setBodyDirty(next !== lastSavedBody.current);
      }}
      font={font}
      fontSize={fontSize}
      lineHeight={lineHeight}
      contentWidth={contentWidth}
      indent={indent}
      paragraphSpacing={paragraphSpacing}
    />
  );

  const compressedView = content ? (
    <OriginalText
      body={content}
      indent={indent}
      paragraphSpacing={paragraphSpacing}
      fontSize={fontSize}
      lineHeight={lineHeight}
      contentWidth={contentWidth}
      font={font}
    />
  ) : (
    <div className="flex flex-col items-center gap-3 rounded-lg border border-dashed border-zinc-200 px-4 py-12 text-center dark:border-zinc-800">
      <p className="text-sm text-zinc-500 dark:text-zinc-400">这一章还没有浓缩正文。</p>
      <button
        type="button"
        onClick={() => setActiveTool('compress')}
        className="rounded-md bg-zinc-900 px-4 py-2 text-xs text-white transition-colors hover:bg-zinc-700 dark:bg-zinc-100 dark:text-zinc-900"
      >
        打开压缩工具
      </button>
    </div>
  );

  return (
    <div className="flex min-h-0 flex-1 overflow-hidden bg-zinc-50/40 dark:bg-zinc-950/40">
      <section className="flex min-w-0 flex-1 flex-col bg-white dark:bg-zinc-950">
        <div className="flex h-10 shrink-0 items-center border-b border-zinc-200 bg-zinc-50/80 px-2 dark:border-zinc-800 dark:bg-zinc-950/60">
          <div
            role="tablist"
            aria-label="章节正文视图"
            className="flex h-full items-center"
          >
          {TABS.map((tab) => {
            const active = view === tab.value;
            return (
              <button
                key={tab.value}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setView(tab.value)}
                className={`border-r border-zinc-200 px-4 py-2 text-xs transition-colors last:border-r-0 dark:border-zinc-800 ${
                  active
                    ? 'border-b-2 border-b-sky-600 bg-white font-medium text-zinc-900 dark:border-b-sky-500 dark:bg-zinc-900 dark:text-zinc-50'
                    : 'text-zinc-500 hover:bg-zinc-100 hover:text-zinc-800 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-100'
                }`}
              >
                {tab.label}
              </button>
            );
          })}
          </div>

          <div className="ml-auto flex items-center gap-1 text-[11px] text-zinc-500 dark:text-zinc-400">
            <button
              type="button"
              onClick={() => setActiveTool((tool) => (tool === 'typography' ? null : 'typography'))}
              className={`rounded px-2 py-1 hover:bg-zinc-100 dark:hover:bg-zinc-800 ${
                activeTool === 'typography' ? 'bg-zinc-100 text-zinc-900 dark:bg-zinc-800 dark:text-zinc-100' : ''
              }`}
            >
              字体
            </button>
            <button
              type="button"
              title="清除空行和段首空格，整理换行"
              onClick={() => {
                const formatted = formatChapterBody(bodyDraft);
                setBodyDraft(formatted);
                setBodyDirty(formatted !== lastSavedBody.current);
              }}
              className="rounded px-2 py-1 hover:bg-zinc-100 dark:hover:bg-zinc-800"
            >
              整理排版
            </button>
            <button
              type="button"
              onClick={() => setActiveTool((tool) => (tool === 'compress' ? null : 'compress'))}
              className={`rounded px-2 py-1 hover:bg-zinc-100 dark:hover:bg-zinc-800 ${
                activeTool === 'compress' ? 'bg-zinc-100 text-zinc-900 dark:bg-zinc-800 dark:text-zinc-100' : ''
              }`}
            >
              压缩
            </button>
            <button
              type="button"
              onClick={() => {
                if (document.fullscreenElement) void document.exitFullscreen();
                else void document.documentElement.requestFullscreen();
              }}
              className="rounded px-2 py-1 hover:bg-zinc-100 dark:hover:bg-zinc-800"
            >
              全屏
            </button>
          </div>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto">
          {view === 'compressed' && <div className="p-6 sm:p-8">{compressedView}</div>}

          {view === 'original' && (
            <div className="p-6 sm:p-8">
              <div
                className="mx-auto mb-10 text-center"
                style={{ maxWidth: `${contentWidth}%` }}
              >
                <input
                  value={titleDraft}
                  onCompositionStart={() => setTitleComposing(true)}
                  onCompositionEnd={(event) => {
                    setTitleComposing(false);
                    const value = event.currentTarget.value;
                    setTitleDraft(value);
                    setTitleDirty(value !== lastSavedTitle.current);
                  }}
                  onChange={(event) => {
                    const value = event.target.value;
                    setTitleDraft(value);
                    setTitleDirty(value !== lastSavedTitle.current);
                    window.dispatchEvent(
                      new CustomEvent(CHAPTER_TITLE_EVENT, {
                        detail: { bookId, idx, title: value },
                      }),
                    );
                  }}
                  aria-label="章节标题"
                  placeholder="填写章节标题"
                  className="w-full border-0 bg-transparent text-center font-semibold text-zinc-900 outline-none placeholder:text-zinc-300 dark:text-zinc-50 dark:placeholder:text-zinc-700"
                  style={{
                    fontSize: `${Math.max(24, fontSize + 8)}px`,
                    fontFamily: fontFamilyCss(font),
                    lineHeight: 1.4,
                  }}
                />
              </div>
              {originalEditor}
            </div>
          )}

          {view === 'compare' && (
          <div className="grid gap-4 p-5 sm:p-6 lg:grid-cols-2">
            <div className="min-w-0">
              <div className="mb-3 text-[11px] font-medium text-zinc-400 dark:text-zinc-500">
                浓缩版
              </div>
              {compressedView}
            </div>
            <div className="min-w-0">
              <div className="mb-3 text-[11px] font-medium text-zinc-400 dark:text-zinc-500">
                原文
              </div>
              <OriginalText
                body={bodyDraft}
                indent={indent}
                paragraphSpacing={paragraphSpacing}
                fontSize={fontSize}
                lineHeight={lineHeight}
                contentWidth={contentWidth}
                font={font}
              />
            </div>
          </div>
          )}
        </div>

        <footer className="flex h-8 shrink-0 items-center justify-between border-t border-zinc-200 bg-zinc-50/80 px-4 text-[11px] text-zinc-400 dark:border-zinc-800 dark:bg-zinc-950/60 dark:text-zinc-500">
          <div className="flex items-center gap-3">
            <span className="tabular-nums">正文 {bodyChars} 字</span>
            <span className="hidden sm:inline">{TABS.find((tab) => tab.value === view)?.label}</span>
          </div>
          <div className="flex items-center gap-3">
            <span className="hidden sm:inline">自动保存</span>
            <span className={saveError ? 'text-red-600 dark:text-red-400' : ''}>
              {saveError ?? saveLabel}
            </span>
          </div>
        </footer>
      </section>

      <aside className="flex shrink-0 border-l border-zinc-200 bg-white dark:border-zinc-800 dark:bg-zinc-950">
        <div className="flex w-12 flex-col items-center gap-1 border-r border-zinc-200 py-3 dark:border-zinc-800">
          {([
            ['typography', '字体'],
            ['compress', '压缩'],
            ['preview', '预览'],
          ] as const).map(([tool, label]) => (
            <button
              key={tool}
              type="button"
              onClick={() => setActiveTool((current) => (current === tool ? null : tool))}
              className={`w-full px-1 py-3 text-[11px] transition-colors ${
                activeTool === tool
                  ? 'bg-zinc-100 text-zinc-900 dark:bg-zinc-800 dark:text-zinc-100'
                  : 'text-zinc-400 hover:bg-zinc-50 hover:text-zinc-700 dark:text-zinc-500 dark:hover:bg-zinc-900 dark:hover:text-zinc-200'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        {activeTool && (
          <div className="h-full w-80 overflow-y-auto p-4">
            <div className="mb-4 flex items-center justify-between">
              <h2 className="text-sm font-medium text-zinc-800 dark:text-zinc-100">
                {activeTool === 'typography' ? '字体与排版' : activeTool === 'compress' ? '压缩工具' : '阅读预览'}
              </h2>
              <button
                type="button"
                onClick={() => setActiveTool(null)}
                className="rounded border border-zinc-200 px-2 py-1 text-[11px] text-zinc-500 dark:border-zinc-800 dark:text-zinc-400"
              >
                收起
              </button>
            </div>

            {activeTool === 'typography' && (
              <div className="flex flex-col gap-4">
                <label className="flex flex-col gap-1.5 text-xs text-zinc-600 dark:text-zinc-300">
                  字体
                  <select
                    value={font}
                    onChange={(event) => setFont(event.target.value as FontPreset)}
                    className="rounded border border-zinc-200 bg-transparent px-2 py-1.5 text-xs dark:border-zinc-800"
                  >
                    <option value="default">默认</option>
                    <option value="serif">宋体 / 衬线</option>
                    <option value="kai">楷体</option>
                    <option value="sans">黑体</option>
                  </select>
                </label>

                <label className="flex flex-col gap-1.5 text-xs text-zinc-600 dark:text-zinc-300">
                  <span className="flex items-center justify-between">
                    字号 <span>{fontSize}px</span>
                  </span>
                  <input
                    type="range"
                    min={12}
                    max={28}
                    value={fontSize}
                    onChange={(event) => setFontSize(Number(event.target.value))}
                  />
                </label>

                <label className="flex flex-col gap-1.5 text-xs text-zinc-600 dark:text-zinc-300">
                  <span className="flex items-center justify-between">
                    行高 <span>{lineHeight.toFixed(1)}</span>
                  </span>
                  <input
                    type="range"
                    min={1.4}
                    max={3}
                    step={0.1}
                    value={lineHeight}
                    onChange={(event) => setLineHeight(Number(event.target.value))}
                  />
                </label>

                <label className="flex flex-col gap-1.5 text-xs text-zinc-600 dark:text-zinc-300">
                  <span className="flex items-center justify-between">
                    正文宽度 <span>{contentWidth}%</span>
                  </span>
                  <input
                    type="range"
                    min={50}
                    max={100}
                    step={5}
                    value={contentWidth}
                    onChange={(event) => setContentWidth(Number(event.target.value))}
                  />
                </label>

                <label className="flex items-center justify-between text-xs text-zinc-600 dark:text-zinc-300">
                  首行缩进
                  <input
                    type="checkbox"
                    checked={indent}
                    onChange={(event) => setIndent(event.target.checked)}
                    className="size-3.5"
                  />
                </label>
                <label className="flex items-center justify-between text-xs text-zinc-600 dark:text-zinc-300">
                  段间空行
                  <input
                    type="checkbox"
                    checked={paragraphSpacing}
                    onChange={(event) => setParagraphSpacing(event.target.checked)}
                    className="size-3.5"
                  />
                </label>

                <div className="rounded-md border border-zinc-200 p-2 text-[11px] leading-5 text-zinc-400 dark:border-zinc-800 dark:text-zinc-500">
                  设置只影响显示，不写入正文。顶部"整理排版"才会清理正文格式。
                </div>
                <p className="text-[11px] text-zinc-400 dark:text-zinc-500">
                  自动保存：{saveLabel}
                </p>
              </div>
            )}

            {activeTool === 'preview' && (
              <div className="flex justify-center">
                <div className="w-[320px] rounded-[28px] border-8 border-zinc-200 bg-white p-5 shadow-sm dark:border-zinc-800 dark:bg-zinc-950">
                  <div className="mx-auto mb-4 h-1.5 w-16 rounded-full bg-zinc-200 dark:bg-zinc-800" />
                  <OriginalText
                    body={view === 'compressed' && content ? content : bodyDraft}
                    indent={indent}
                    paragraphSpacing={paragraphSpacing}
                    fontSize={Math.min(fontSize, 18)}
                    lineHeight={lineHeight}
                    contentWidth={100}
                    font={font}
                  />
                </div>
              </div>
            )}

            {activeTool === 'compress' && (
              <>
                {content && (
                  <div className="mb-4 rounded-lg bg-zinc-50 p-3 text-[11px] leading-6 text-zinc-500 dark:bg-zinc-950 dark:text-zinc-400">
                    <div className="flex items-center gap-2">
                      <QualityBadge
                        ratio={saved.ratio}
                        ratioMin={ratioMin}
                        ratioMax={ratioMax}
                        isManual={Boolean(manualState?.ok)}
                      />
                      <span>{chars} 字 / 原文 {originalChars} 字</span>
                    </div>
                    <p className="mt-1">
                      来源 {shownAgentName} · {shownModel} · {shownThinking ? '思考' : '未思考'}
                    </p>
                    <p>允许 {Math.round(ratioMin * 100)}%–{Math.round(ratioMax * 100)}%</p>
                  </div>
                )}

                {editing ? (
                  <ManualEditor
                    action={manualAction}
                    bookId={bookId}
                    idx={idx}
                    draft={draft}
                    onDraftChange={setDraft}
                    onCancel={() => setEditing(false)}
                  />
                ) : (
                  <div className="flex flex-col gap-3">
                    <form action={action} className="flex flex-col gap-2">
                      <input type="hidden" name="bookId" value={bookId} />
                      <input type="hidden" name="idx" value={idx} />
                      <label className="flex flex-col gap-1">
                        <span className="text-[11px] text-zinc-400 dark:text-zinc-500">执行智能体</span>
                        <select
                          name="agentId"
                          value={compressAgentId}
                          onChange={(event) => setCompressAgentId(event.target.value)}
                          className="rounded-md border border-zinc-200 bg-transparent px-2 py-1.5 text-xs text-zinc-600 outline-none dark:border-zinc-800 dark:text-zinc-300"
                        >
                          {agents.length === 0 && <option value="">未配置智能体</option>}
                          {agents.map((agent) => (
                            <option key={agent.id} value={agent.id}>
                              {agent.name} · {agent.model}
                            </option>
                          ))}
                        </select>
                      </label>
                      <RunButton hasContent={Boolean(content)} disabled={!compressAgentId} />
                    </form>

                    <button
                      type="button"
                      onClick={() => {
                        setDraft(content ?? '');
                        setEditing(true);
                      }}
                      className="rounded-md border border-zinc-200 px-3 py-1.5 text-xs text-zinc-600 transition-colors hover:bg-zinc-100 dark:border-zinc-800 dark:text-zinc-300 dark:hover:bg-zinc-900"
                    >
                      手工编辑
                    </button>

                    {content && (
                      <form action={removeCompression}>
                        <input type="hidden" name="bookId" value={bookId} />
                        <input type="hidden" name="idx" value={idx} />
                        <button
                          type="submit"
                          className="w-full rounded-md border border-red-200 px-3 py-1.5 text-xs text-red-600 transition-colors hover:bg-red-50 dark:border-red-900 dark:text-red-400 dark:hover:bg-red-950"
                        >
                          删除浓缩正文
                        </button>
                      </form>
                    )}

                    {chosenAgent && (
                      <p className="text-[11px] leading-5 text-zinc-400 dark:text-zinc-500">
                        当前选择：{chosenAgent.name}（{chosenAgent.model}）
                      </p>
                    )}
                  </div>
                )}

                {state?.error && (
                  <p className="mt-3 text-xs text-red-600 dark:text-red-400">{state.error}</p>
                )}
                {manualState?.error && (
                  <p className="mt-3 text-xs text-red-600 dark:text-red-400">{manualState.error}</p>
                )}
              </>
            )}
          </div>
        )}
      </aside>
    </div>
  );
}
